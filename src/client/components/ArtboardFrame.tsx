import {
  AlertTriangle,
  Check,
  Download,
  History,
  Lock,
  Maximize2,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { type MouseEvent, memo, type PointerEvent, useMemo, useState } from 'react';
import { buildArtboardSrcdoc } from '../../shared/html-runtime.js';
import type { Artboard, ArtboardAuditReport, BoardFont, Comment } from '../../shared/types.js';
import {
  buildIframeBridgeScript,
  type ResolvedPinPosition,
  type ToolMode,
} from '../lib/iframe-bridge.js';

export interface ArtboardFrameProps {
  artboard: Artboard;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  auditReport?: ArtboardAuditReport;
  vendorBaseUrl: string;
  zoom: number;
  toolMode: ToolMode;
  isVirtualized: boolean;
  isInteracting: boolean;
  isSelected: boolean;
  isSingleSelected: boolean;
  isLocked: boolean;
  isDecided?: boolean;
  isSelectedForCompare: boolean;
  isMcpHighlighted?: boolean;
  openComments: Comment[];
  pinPositions: ResolvedPinPosition[];
  activePinCommentId?: string | null;
  highlightedCommentId?: string | null;
  runtimeError?: string;
  registerIframe: (artboardId: string, el: HTMLIFrameElement | null) => void;
  onStartDrag: (artboard: Artboard, event: PointerEvent<HTMLDivElement>) => void;
  onStartResize: (
    artboard: Artboard,
    edge: 'e' | 's' | 'se',
    event: PointerEvent<HTMLDivElement>,
  ) => void;
  onRenameTitle: (artboardId: string, title: string) => Promise<void>;
  onContextMenu: (artboard: Artboard, event: MouseEvent<HTMLDivElement>) => void;
  onOpenSingleView: (artboard: Artboard) => void;
  onToggleCompare: (artboardId: string) => void;
  onOpenHistory: (artboard: Artboard) => void;
  onRevertPrevious: (artboard: Artboard) => void;
  onDelete: (artboardId: string) => void;
  onSelectPin?: (comment: Comment) => void;
}

export const ArtboardFrame = memo(function ArtboardFrame({
  artboard,
  boardTokensCss,
  boardFonts,
  auditReport,
  vendorBaseUrl,
  zoom,
  toolMode,
  isVirtualized,
  isInteracting,
  isSelected,
  isSingleSelected,
  isLocked,
  isDecided = false,
  isSelectedForCompare,
  isMcpHighlighted = false,
  openComments,
  pinPositions,
  activePinCommentId,
  highlightedCommentId,
  runtimeError,
  registerIframe,
  onStartDrag,
  onStartResize,
  onRenameTitle,
  onContextMenu,
  onOpenSingleView,
  onToggleCompare,
  onOpenHistory,
  onRevertPrevious,
  onDelete,
  onSelectPin,
}: ArtboardFrameProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(artboard.title);
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);

  const pinPosMap = useMemo(() => new Map(pinPositions.map((p) => [p.id, p])), [pinPositions]);
  const srcdoc = useMemo(() => {
    if (isVirtualized) {
      return '';
    }
    return buildArtboardSrcdoc({
      artboardId: artboard.id,
      html: artboard.html,
      boardTokensCss,
      artboardTokensCss: artboard.tokensCss,
      boardFonts,
      vendorBaseUrl,
      bridgeScript: buildIframeBridgeScript(artboard.id),
      pauseAnimations: true,
    });
  }, [
    isVirtualized,
    artboard.id,
    artboard.html,
    artboard.tokensCss,
    boardTokensCss,
    boardFonts,
    vendorBaseUrl,
  ]);

  const badgeText = [artboard.source.agent, artboard.source.model].filter(Boolean).join(' / ');
  const invScale = 1 / Math.max(zoom, 0.1);
  const ringPx = Math.max(2, Math.round(2.5 * invScale * 10) / 10);
  const cornerSize = Math.max(7, Math.round(8 * invScale));
  const titleFontSize = zoom < 0.7 ? Math.round(12 * Math.min(2.6, 0.7 / Math.max(zoom, 0.1))) : 12;
  const useShield =
    isInteracting ||
    toolMode === 'select' ||
    toolMode === 'hand' ||
    toolMode === 'artboard' ||
    toolMode === 'section';

  const commitTitleRename = async () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === artboard.title) {
      setTitleDraft(artboard.title);
      return;
    }
    await onRenameTitle(artboard.id, trimmed);
  };

  return (
    <div
      data-testid={`artboard-frame-${artboard.id}`}
      data-artboard-id={artboard.id}
      data-selected={isSelected ? 'true' : 'false'}
      data-locked={isLocked ? 'true' : 'false'}
      style={{
        transform: `translate3d(${artboard.x}px, ${artboard.y}px, 0)`,
        width: `${artboard.width}px`,
      }}
      className="oc-artboard-wrap absolute top-0 left-0 overflow-visible"
    >
      <div
        data-testid={`artboard-drag-handle-${artboard.id}`}
        onPointerDown={(e) => onStartDrag(artboard, e)}
        onContextMenu={(e) => onContextMenu(artboard, e)}
        className={`flex items-center justify-between gap-2 px-0.5 py-1.5 select-none ${
          isLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isLocked && (
            <Lock
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--oc-brand)' }}
              aria-label="Locked"
            />
          )}
          {editingTitle ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              aria-label={`Rename ${artboard.title}`}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void commitTitleRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitTitleRename();
                } else if (e.key === 'Escape') {
                  setTitleDraft(artboard.title);
                  setEditingTitle(false);
                }
              }}
              className="bg-[#1c1916] border border-[var(--oc-accent)] rounded px-1.5 py-0.5 text-xs text-[#ece7df] focus:outline-none min-w-[120px]"
            />
          ) : (
            <span
              onDoubleClick={(e) => {
                e.stopPropagation();
                setTitleDraft(artboard.title);
                setEditingTitle(true);
              }}
              title="Double-click to rename"
              style={{
                color: isSelected ? 'var(--oc-accent)' : 'var(--oc-ink)',
                fontSize: `${titleFontSize}px`,
                lineHeight: 1.25,
                fontWeight: isSelected ? 600 : 400,
              }}
              className="truncate"
            >
              {artboard.title}
            </span>
          )}
          {isDecided && (
            <span
              data-testid={`artboard-decided-badge-${artboard.id}`}
              className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border border-emerald-500/40 bg-emerald-950/70 text-emerald-300"
            >
              Decided
            </span>
          )}
          {badgeText && zoom >= 0.45 && !editingTitle && (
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
          {auditReport && auditReport.issues.length > 0 && (
            <button
              type="button"
              data-testid={`artboard-audit-badge-${artboard.id}`}
              aria-label={`Audit score ${auditReport.score} (${auditReport.issues.length} issues)`}
              onClick={() => setShowAuditDrawer((prev) => !prev)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border cursor-pointer"
              style={
                auditReport.issues.some((i) => i.severity === 'error')
                  ? { background: '#3f151b', borderColor: '#be123c', color: '#fda4af' }
                  : { background: '#2d2312', borderColor: '#b45309', color: '#fcd34d' }
              }
            >
              <ShieldAlert className="w-3 h-3" />
              {auditReport.score} ({auditReport.issues.length})
            </button>
          )}
          <button
            type="button"
            title="Single View"
            aria-label={`Open Single View for ${artboard.title}`}
            onClick={() => onOpenSingleView(artboard)}
            className="p-1 rounded cursor-pointer hover:text-white"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <a
            href={`/api/artboards/${encodeURIComponent(artboard.id)}/export.html`}
            download
            title="Download HTML"
            aria-label={`Download ${artboard.title} HTML`}
            className="p-1 rounded cursor-pointer hover:text-white"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <Download className="w-3.5 h-3.5" />
          </a>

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

      {showAuditDrawer && auditReport && auditReport.issues.length > 0 && (
        <div
          data-testid={`artboard-audit-drawer-${artboard.id}`}
          onPointerDown={(e) => e.stopPropagation()}
          className="px-3 py-2 bg-[#1a1512] border-b border-amber-500/30 text-[11px] text-amber-100 space-y-1.5"
        >
          <div className="flex items-center justify-between font-medium">
            <span>
              Audit Score: {auditReport.score}/100 ({auditReport.issues.length} issue
              {auditReport.issues.length === 1 ? '' : 's'})
            </span>
            <button
              type="button"
              onClick={() => setShowAuditDrawer(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          <ul className="space-y-1 max-h-40 overflow-y-auto">
            {auditReport.issues.map((issue) => (
              <li
                key={`${issue.ruleId}-${issue.message}-${issue.fixHint}`}
                className="rounded bg-black/30 px-2 py-1"
              >
                <span
                  className={
                    issue.severity === 'error'
                      ? 'text-rose-300 font-semibold'
                      : 'text-amber-300 font-semibold'
                  }
                >
                  [{issue.ruleId}]
                </span>{' '}
                {issue.message} <span className="text-slate-400">({issue.fixHint})</span>
              </li>
            ))}
          </ul>
        </div>
      )}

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

      <div
        className="relative"
        style={{ width: `${artboard.width}px`, height: `${artboard.height}px` }}
      >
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
          <iframe
            ref={(el) => registerIframe(artboard.id, el)}
            title={artboard.title}
            data-artboard-id={artboard.id}
            sandbox="allow-scripts"
            srcDoc={srcdoc}
            style={{ width: `${artboard.width}px`, height: `${artboard.height}px` }}
            className={`block bg-white border-0 rounded-xl ${useShield ? 'pointer-events-none' : ''}`}
          />
        )}

        {useShield && (
          <div
            data-testid={`artboard-shield-${artboard.id}`}
            onPointerDown={(e) => onStartDrag(artboard, e)}
            onDoubleClick={() => onOpenSingleView(artboard)}
            onContextMenu={(e) => onContextMenu(artboard, e)}
            className={`absolute inset-0 rounded-xl ${
              toolMode === 'hand'
                ? 'cursor-grab'
                : toolMode === 'artboard' || toolMode === 'section'
                  ? 'cursor-crosshair'
                  : ''
            }`}
            style={{ background: 'transparent' }}
          />
        )}

        {(isSelected || isSelectedForCompare || isMcpHighlighted) && (
          <div
            data-testid={`artboard-selection-ring-${artboard.id}`}
            className="pointer-events-none absolute inset-0 rounded-xl"
            style={{
              boxShadow: isMcpHighlighted
                ? `0 0 0 ${ringPx}px var(--oc-brand), 0 0 ${18 * invScale}px rgba(232, 93, 4, 0.55)`
                : `0 0 0 ${ringPx}px var(--oc-accent), 0 0 ${16 * invScale}px rgba(110, 168, 255, 0.45)`,
            }}
          >
            {isSelected &&
              [
                { id: 'tl', style: { top: -cornerSize / 2, left: -cornerSize / 2 } },
                { id: 'tr', style: { top: -cornerSize / 2, right: -cornerSize / 2 } },
                { id: 'bl', style: { bottom: -cornerSize / 2, left: -cornerSize / 2 } },
                { id: 'br', style: { bottom: -cornerSize / 2, right: -cornerSize / 2 } },
              ].map((corner) => (
                <span
                  key={corner.id}
                  className="absolute rounded-[2px] bg-white"
                  style={{
                    width: `${cornerSize}px`,
                    height: `${cornerSize}px`,
                    border: `${Math.max(1.5, Math.round(1.5 * invScale))}px solid var(--oc-accent)`,
                    ...corner.style,
                  }}
                />
              ))}
          </div>
        )}

        {isSingleSelected && !isLocked && toolMode === 'select' && (
          <>
            <div
              data-testid={`artboard-resize-e-${artboard.id}`}
              onPointerDown={(e) => onStartResize(artboard, 'e', e)}
              className="absolute top-2 bottom-2 -right-2 w-4 cursor-ew-resize"
            />
            <div
              data-testid={`artboard-resize-s-${artboard.id}`}
              onPointerDown={(e) => onStartResize(artboard, 's', e)}
              className="absolute left-2 right-2 -bottom-2 h-4 cursor-ns-resize"
            />
            <div
              data-testid={`artboard-resize-se-${artboard.id}`}
              onPointerDown={(e) => onStartResize(artboard, 'se', e)}
              className="absolute -right-2 -bottom-2 w-5 h-5 cursor-nwse-resize"
            />
          </>
        )}

        {!isVirtualized && openComments.length > 0 && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {openComments.map((comment, idx) => {
              const resolved = pinPosMap.get(comment.id);
              const left = resolved ? resolved.left : (comment.xPct / 100) * artboard.width;
              const top = resolved ? resolved.top : (comment.yPct / 100) * artboard.height;
              const resolvedBy = resolved ? resolved.resolvedBy : 'fallback';
              const isHighlighted =
                highlightedCommentId === comment.id || activePinCommentId === comment.id;
              return (
                <button
                  key={comment.id}
                  type="button"
                  data-testid={`comment-pin-${comment.id}`}
                  data-resolved-by={resolvedBy}
                  title={comment.body}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onSelectPin?.(comment)}
                  className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 h-6 w-6 rounded-full text-white text-[11px] font-bold shadow-lg ring-2 ring-white flex items-center justify-center cursor-pointer ${
                    isHighlighted ? 'oc-pin-pulse scale-110' : ''
                  }`}
                  style={{
                    left: `${left}px`,
                    top: `${top}px`,
                    background: isHighlighted ? 'var(--oc-brand)' : 'var(--oc-accent)',
                  }}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});
