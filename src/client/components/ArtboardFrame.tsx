import {
  AlertTriangle,
  ArrowDownToLine,
  History,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  type MouseEvent,
  memo,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type {
  Artboard,
  ArtboardAuditReport,
  BoardFont,
  BoardPresenceUser,
  Comment,
} from '../../shared/types.js';
import {
  buildIframeBridgeScript,
  type ResolvedPinPosition,
  type ToolMode,
} from '../lib/iframe-bridge.js';
import type { LiveCursorMotionMode, LiveEditCursorTarget } from '../lib/live-cursor-state.js';
import { AgentCursorOverlay } from './AgentCursorOverlay.js';
import type { PendingCommentPick } from './CommentsPanel.js';

export type FlowWiringState =
  | { kind: 'idle' }
  | {
      kind: 'dragging-port';
      fromArtboardId: string;
      startX: number;
      startY: number;
    }
  | {
      kind: 'picking-target';
      fromArtboardId: string;
      triggerSelector: string | null;
      triggerSnippet: string | null;
      suggestedLabel: string;
      anchorX: number;
      anchorY: number;
    }
  | {
      kind: 'repicking-trigger';
      flowId: string;
      fromArtboardId: string;
    };

export interface ArtboardFrameProps {
  artboard: Artboard;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  auditReport?: ArtboardAuditReport;
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  zoom: number;
  toolMode: ToolMode;
  flowWiringState?: FlowWiringState;
  isVirtualized: boolean;
  isInteracting: boolean;
  isSelected: boolean;
  isSingleSelected: boolean;
  isLocked: boolean;
  readOnly?: boolean;
  presenceUsers?: BoardPresenceUser[];
  presenceSelfId?: string | null;
  isDecided?: boolean;
  isPrototypeStart?: boolean;
  isSelectedForCompare: boolean;
  isMcpHighlighted?: boolean;
  isAgentWorking?: boolean;
  editCursorTarget?: LiveEditCursorTarget | null;
  cursorMotionMode?: LiveCursorMotionMode;
  forceEditingTitle?: boolean;
  onEndRenameTitle?: (artboardId: string) => void;
  openComments: Comment[];
  pinPositions: ResolvedPinPosition[];
  pendingCommentPick?: PendingCommentPick | null;
  activePinCommentId?: string | null;
  highlightedCommentId?: string | null;
  runtimeError?: string;
  contentHeight?: number;
  onFitHeight?: (artboardId: string, contentHeight: number) => void | Promise<void>;
  precompiledTailwindCss?: string;
  isCssPending?: boolean;
  thumbnailUrl?: string | null;
  onPromoteArtboard?: (artboardId: string) => void;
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
  onOpenAudit: (artboard: Artboard) => void;
  onOpenHistory?: (artboardId: string) => void;
  onRevertPrevious: (artboard: Artboard) => void;
  onSelectPin?: (comment: Comment) => void;
  onHoverPinStart?: (comment: Comment) => void;
  onHoverPinEnd?: () => void;
  onFlowHeaderClick?: (artboard: Artboard) => void;
  onFlowTargetPick?: (toArtboardId: string) => void;
  onFlowPortPointerDown?: (
    artboard: Artboard,
    edge: 'top' | 'right' | 'bottom' | 'left',
    event: PointerEvent<HTMLButtonElement>,
  ) => void;
}

export const ArtboardFrame = memo(function ArtboardFrame({
  artboard,
  boardTokensCss,
  boardFonts,
  auditReport,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  zoom,
  toolMode,
  flowWiringState = { kind: 'idle' },
  isVirtualized,
  isInteracting,
  isSelected,
  isSingleSelected,
  isLocked,
  readOnly = false,
  presenceUsers = [],
  presenceSelfId = null,
  isDecided = false,
  isPrototypeStart = false,
  isSelectedForCompare,
  isMcpHighlighted = false,
  isAgentWorking = false,
  editCursorTarget = null,
  cursorMotionMode = 'animated',
  forceEditingTitle = false,
  onEndRenameTitle,
  openComments,
  pinPositions,
  pendingCommentPick,
  activePinCommentId,
  highlightedCommentId,
  runtimeError,
  contentHeight,
  onFitHeight,
  precompiledTailwindCss,
  isCssPending = false,
  thumbnailUrl,
  onPromoteArtboard,
  registerIframe,
  onStartDrag,
  onStartResize,
  onRenameTitle,
  onContextMenu,
  onOpenSingleView,
  onOpenAudit,
  onOpenHistory,
  onRevertPrevious,
  onSelectPin,
  onHoverPinStart,
  onHoverPinEnd,
  onFlowHeaderClick,
  onFlowTargetPick,
  onFlowPortPointerDown,
}: ArtboardFrameProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(artboard.title);
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const committingTitleRef = useRef(false);
  const promoteDownRef = useRef<{ x: number; y: number } | null>(null);
  const lastSrcdocRef = useRef('');
  const resolvedThumbUrl =
    thumbnailUrl !== undefined ? thumbnailUrl : (artboard.thumbnailUrl ?? null);
  const thumbError = resolvedThumbUrl !== null && failedThumbUrl === resolvedThumbUrl;

  useEffect(() => {
    if (forceEditingTitle) {
      committingTitleRef.current = false;
      setTitleDraft(artboard.title);
      setEditingTitle(true);
    }
  }, [forceEditingTitle, artboard.title]);

  const pinPosMap = useMemo(() => new Map(pinPositions.map((p) => [p.id, p])), [pinPositions]);
  const presenceEditorName =
    presenceUsers.find(
      (user) => user.userId !== presenceSelfId && user.editingArtboardId === artboard.id,
    )?.name ?? null;
  const srcdoc = useMemo(() => {
    if (isVirtualized) {
      lastSrcdocRef.current = '';
      return '';
    }
    if (isCssPending && lastSrcdocRef.current) {
      return lastSrcdocRef.current;
    }
    const next = renderArtboardDocument({
      artboard: {
        id: artboard.id,
        html: artboard.html,
        tokensCss: artboard.tokensCss,
        tweakControls: artboard.tweakControls,
      },
      boardTokensCss,
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
      bridgeScript: buildIframeBridgeScript(artboard.id),
      pauseAnimations: true,
      precompiledTailwindCss,
      previewNavigationGuard: true,
      scrollbarMode: 'hidden',
    });
    lastSrcdocRef.current = next;
    return next;
  }, [
    isVirtualized,
    isCssPending,
    artboard.id,
    artboard.html,
    artboard.tokensCss,
    artboard.tweakControls,
    precompiledTailwindCss,
    boardTokensCss,
    boardFonts,
    vendorBaseUrl,
    assetBaseUrl,
    cloudCsp,
  ]);

  const badgeText = [artboard.source.agent, artboard.source.model].filter(Boolean).join(' / ');
  const invScale = 1 / Math.max(zoom, 0.1);
  const ringPx = Math.max(2, Math.round(2.5 * invScale * 10) / 10);
  const cornerSize = Math.max(7, Math.round(8 * invScale));
  const titleFontSize = zoom < 0.7 ? Math.round(12 * Math.min(2.6, 0.7 / Math.max(zoom, 0.1))) : 12;
  const isFlowPickingTarget = toolMode === 'flow' && flowWiringState.kind === 'picking-target';
  const isFlowDraggingPort = toolMode === 'flow' && flowWiringState.kind === 'dragging-port';
  const showFlowPorts =
    toolMode === 'flow' &&
    (flowWiringState.kind === 'idle' ||
      (flowWiringState.kind === 'dragging-port' && flowWiringState.fromArtboardId === artboard.id));
  const isFlowRePickingOther =
    toolMode === 'flow' &&
    flowWiringState.kind === 'repicking-trigger' &&
    flowWiringState.fromArtboardId !== artboard.id;
  const useShield =
    isInteracting ||
    isFlowPickingTarget ||
    isFlowDraggingPort ||
    isFlowRePickingOther ||
    toolMode === 'select' ||
    toolMode === 'hand' ||
    toolMode === 'artboard';

  const commitTitleRename = async () => {
    if (committingTitleRef.current) {
      return;
    }
    committingTitleRef.current = true;
    setEditingTitle(false);
    onEndRenameTitle?.(artboard.id);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === artboard.title) {
      setTitleDraft(artboard.title);
      committingTitleRef.current = false;
      return;
    }
    try {
      await onRenameTitle(artboard.id, trimmed);
    } finally {
      committingTitleRef.current = false;
    }
  };

  return (
    <div
      data-testid={`artboard-frame-${artboard.id}`}
      data-artboard-id={artboard.id}
      data-selected={isSelected ? 'true' : 'false'}
      data-locked={isLocked || readOnly ? 'true' : 'false'}
      style={{
        transform: `translate3d(${artboard.x}px, ${artboard.y}px, 0)`,
        width: `${artboard.width}px`,
        zIndex: 10,
      }}
      className="oc-artboard-wrap absolute top-0 left-0 overflow-visible"
    >
      <div
        data-testid={`artboard-drag-handle-${artboard.id}`}
        onPointerDown={(e) => {
          if (toolMode === 'flow' && e.button === 0) {
            e.stopPropagation();
            if (isFlowPickingTarget) {
              onFlowTargetPick?.(artboard.id);
            } else {
              onFlowHeaderClick?.(artboard);
            }
            return;
          }
          onStartDrag(artboard, e);
        }}
        onContextMenu={(e) => onContextMenu(artboard, e)}
        className={`flex items-center justify-between gap-2 px-0.5 py-1.5 select-none ${
          toolMode === 'flow'
            ? 'cursor-crosshair'
            : isLocked || readOnly
              ? 'cursor-default'
              : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isLocked && !readOnly && (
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
                  e.stopPropagation();
                  setTitleDraft(artboard.title);
                  setEditingTitle(false);
                  onEndRenameTitle?.(artboard.id);
                }
              }}
              className="border border-[var(--oc-accent)] rounded px-1.5 py-0.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] min-w-[120px]"
              style={{ background: 'var(--oc-surface)', color: 'var(--oc-text)' }}
            />
          ) : (
            <span
              onDoubleClick={(e) => {
                if (readOnly) {
                  return;
                }
                e.stopPropagation();
                setTitleDraft(artboard.title);
                setEditingTitle(true);
              }}
              title={readOnly ? undefined : 'Double-click to rename'}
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
          {presenceEditorName && (
            <span
              data-testid={`artboard-editing-badge-${artboard.id}`}
              className="shrink-0 text-[11px] truncate"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              {presenceEditorName} editing
            </span>
          )}
          {isPrototypeStart && (
            <span
              data-testid={`artboard-start-badge-${artboard.id}`}
              className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              Start
            </span>
          )}
          {isDecided && (
            <span
              data-testid={`artboard-decided-badge-${artboard.id}`}
              className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold"
              style={{ background: 'var(--oc-success-bg)', color: 'var(--oc-success)' }}
            >
              ✓ Decided
            </span>
          )}
          {badgeText && zoom >= 0.45 && !editingTitle && (
            <span
              data-testid={`artboard-badge-${artboard.id}`}
              className="shrink-0 text-[11px] font-mono truncate"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              {badgeText}
            </span>
          )}
          {isAgentWorking && (
            <span
              data-testid={`artboard-working-badge-${artboard.id}`}
              className="oc-font-mono shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-semibold uppercase tracking-[0.04em]"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              <span>Agent updating</span>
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
              onClick={() => onOpenAudit(artboard)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border cursor-pointer"
              style={
                auditReport.issues.some((i) => i.severity === 'error')
                  ? {
                      background: 'var(--oc-danger-bg)',
                      borderColor: 'var(--oc-danger)',
                      color: 'var(--oc-danger)',
                    }
                  : {
                      background: 'var(--oc-warning-bg)',
                      borderColor: 'var(--oc-warning)',
                      color: 'var(--oc-warning)',
                    }
              }
            >
              <ShieldAlert className="w-3 h-3" />
              {auditReport.score} ({auditReport.issues.length})
            </button>
          )}
          {onOpenHistory && (
            <button
              type="button"
              data-testid={`artboard-history-btn-${artboard.id}`}
              aria-label="Version history"
              title="Version history"
              onClick={() => onOpenHistory(artboard.id)}
              className="inline-flex items-center justify-center w-5 h-5 rounded cursor-pointer transition-colors"
              style={{
                color: 'var(--oc-text-muted)',
              }}
            >
              <History className="w-3 h-3" />
            </button>
          )}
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
            data-testid={`artboard-error-action-${artboard.id}`}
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
        onPointerEnter={() => setIsHovered(true)}
        onPointerLeave={() => setIsHovered(false)}
        style={{ width: `${artboard.width}px`, height: `${artboard.height}px` }}
      >
        <div
          className="w-full h-full rounded-xl overflow-hidden"
          style={{ boxShadow: 'var(--oc-artboard-shadow)' }}
        >
          {isVirtualized ? (
            <div
              data-testid={`artboard-placeholder-${artboard.id}`}
              onPointerDown={(e) => {
                if (e.button === 0) {
                  promoteDownRef.current = { x: e.clientX, y: e.clientY };
                }
              }}
              onPointerUp={(e) => {
                const down = promoteDownRef.current;
                promoteDownRef.current = null;
                if (
                  down &&
                  e.button === 0 &&
                  Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 6
                ) {
                  onPromoteArtboard?.(artboard.id);
                }
              }}
              className="flex flex-col items-center justify-center text-xs gap-1"
              style={{
                width: `${artboard.width}px`,
                height: `${artboard.height}px`,
                background: 'var(--oc-surface)',
                color: 'var(--oc-text-muted)',
              }}
            >
              {resolvedThumbUrl && !thumbError ? (
                <img
                  data-testid={`artboard-thumbnail-${artboard.id}`}
                  src={resolvedThumbUrl}
                  alt={artboard.title}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setFailedThumbUrl(resolvedThumbUrl)}
                  className="w-full h-full object-cover object-top block select-none pointer-events-none"
                />
              ) : (
                <>
                  <span className="font-medium" style={{ color: 'var(--oc-text)' }}>
                    {artboard.title}
                  </span>
                  <span>Off-screen artboard (virtualized)</span>
                </>
              )}
            </div>
          ) : (
            <iframe
              ref={(el) => registerIframe(artboard.id, el)}
              title={artboard.title}
              data-artboard-id={artboard.id}
              sandbox="allow-scripts"
              srcDoc={srcdoc}
              style={{
                width: `${artboard.width}px`,
                height: `${artboard.height}px`,
                backgroundColor: 'transparent',
                colorScheme: 'dark',
              }}
              className={`block border-0 ${useShield ? 'pointer-events-none' : ''}`}
            />
          )}
        </div>

        {isFlowPickingTarget && (
          <div
            data-testid={`flow-target-pick-overlay-${artboard.id}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.button === 0) {
                onFlowTargetPick?.(artboard.id);
              }
            }}
            className="absolute inset-0 rounded-xl z-20 cursor-crosshair flex items-center justify-center border-2 transition-colors"
            style={{
              background:
                flowWiringState.fromArtboardId === artboard.id
                  ? 'rgba(24, 24, 28, 0.35)'
                  : 'var(--oc-flow-drop-tint)',
              borderColor:
                flowWiringState.fromArtboardId === artboard.id
                  ? 'var(--oc-border-strong)'
                  : 'var(--oc-accent)',
            }}
          >
            <span
              className="px-2.5 py-1 rounded-full text-[11px] font-semibold shadow-md"
              style={{
                background: 'var(--oc-surface)',
                color: 'var(--oc-text)',
                border: '1px solid var(--oc-border-strong)',
              }}
            >
              {flowWiringState.fromArtboardId === artboard.id
                ? 'Source screen (click to cancel)'
                : `Connect to ${artboard.title}`}
            </span>
          </div>
        )}

        {isFlowDraggingPort && flowWiringState.fromArtboardId !== artboard.id && (
          <div
            data-testid={`flow-target-drop-overlay-${artboard.id}`}
            className="pointer-events-none absolute inset-0 rounded-xl z-20 flex items-center justify-center border-2 transition-colors"
            style={{
              background: 'var(--oc-flow-drop-tint)',
              borderColor: 'var(--oc-accent)',
            }}
          >
            <span
              className="px-2.5 py-1 rounded-full text-[11px] font-semibold shadow-md"
              style={{
                background: 'var(--oc-surface)',
                color: 'var(--oc-text)',
                border: '1px solid var(--oc-border-strong)',
              }}
            >
              Drop to connect to {artboard.title}
            </span>
          </div>
        )}

        {showFlowPorts &&
          (
            [
              {
                edge: 'top',
                style: {
                  top: 0,
                  left: '50%',
                  transform: `translate(-50%, -50%) scale(${invScale})`,
                },
              },
              {
                edge: 'right',
                style: {
                  top: '50%',
                  right: 0,
                  transform: `translate(50%, -50%) scale(${invScale})`,
                },
              },
              {
                edge: 'bottom',
                style: {
                  bottom: 0,
                  left: '50%',
                  transform: `translate(-50%, 50%) scale(${invScale})`,
                },
              },
              {
                edge: 'left',
                style: {
                  top: '50%',
                  left: 0,
                  transform: `translate(-50%, -50%) scale(${invScale})`,
                },
              },
            ] as const
          ).map(({ edge, style }) => (
            <button
              key={edge}
              type="button"
              data-testid={`flow-port-${edge}-${artboard.id}`}
              aria-label={`Wire flow from ${artboard.title} (${edge})`}
              title="Drag to connect screen, or click to pick target"
              onPointerDown={(e) => {
                if (e.button !== 0) {
                  return;
                }
                e.stopPropagation();
                onFlowPortPointerDown?.(artboard, edge, e);
              }}
              className="absolute z-30 w-6 h-6 rounded-full flex items-center justify-center border shadow-md cursor-crosshair transition-transform hover:scale-110"
              style={{
                ...style,
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-accent)',
                color: 'var(--oc-accent)',
              }}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          ))}

        {useShield && !isFlowPickingTarget && (
          <div
            data-testid={`artboard-shield-${artboard.id}`}
            onPointerDown={(e) => {
              if (isVirtualized && e.button === 0) {
                promoteDownRef.current = { x: e.clientX, y: e.clientY };
              }
              onStartDrag(artboard, e);
            }}
            onPointerUp={(e) => {
              const down = promoteDownRef.current;
              promoteDownRef.current = null;
              if (
                isVirtualized &&
                down &&
                e.button === 0 &&
                Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 6
              ) {
                onPromoteArtboard?.(artboard.id);
              }
            }}
            onDoubleClick={() => onOpenSingleView(artboard)}
            onContextMenu={(e) => onContextMenu(artboard, e)}
            className={`absolute inset-0 rounded-xl ${
              toolMode === 'hand'
                ? 'cursor-grab'
                : toolMode === 'artboard'
                  ? 'cursor-crosshair'
                  : ''
            }`}
            style={{ background: 'transparent' }}
          />
        )}

        {editCursorTarget && (
          <AgentCursorOverlay target={editCursorTarget} motionMode={cursorMotionMode} zoom={zoom} />
        )}

        {isHovered &&
          !isSelected &&
          !isSelectedForCompare &&
          !isMcpHighlighted &&
          !isAgentWorking &&
          !isInteracting && (
            <div
              data-testid={`artboard-hover-ring-${artboard.id}`}
              className="pointer-events-none absolute inset-0 rounded-xl"
              style={{
                boxShadow: `0 0 0 ${Math.max(1.5, Math.round(1.5 * invScale * 10) / 10)}px var(--oc-artboard-hover-ring)`,
              }}
            />
          )}

        {onFitHeight &&
          typeof contentHeight === 'number' &&
          !isVirtualized &&
          !readOnly &&
          !isLocked &&
          !isInteracting &&
          toolMode === 'select' &&
          contentHeight - artboard.height > 24 &&
          artboard.height < 4000 && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-12 rounded-b-xl"
                style={{
                  background: 'linear-gradient(to bottom, transparent, rgba(0, 0, 0, 0.14))',
                }}
              />
              <button
                type="button"
                data-testid={`artboard-fit-height-${artboard.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  void onFitHeight(artboard.id, contentHeight);
                }}
                title={`Expand screen height to ${Math.min(4000, Math.ceil(contentHeight))}px`}
                className="oc-glass-panel absolute left-1/2 bottom-3 z-20 inline-flex items-center gap-1.5 rounded-full font-semibold whitespace-nowrap cursor-pointer transition-transform hover:scale-[1.03]"
                style={{
                  transform: `translateX(-50%) scale(${Math.min(2.2, Math.max(1, invScale))})`,
                  transformOrigin: 'center bottom',
                  padding: '5px 11px',
                  fontSize: '11.5px',
                  background: 'var(--oc-glass)',
                  border: '1px solid var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                  boxShadow: 'var(--oc-depth)',
                }}
              >
                <ArrowDownToLine
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                  aria-hidden="true"
                />
                <span>Fit height</span>
              </button>
            </>
          )}

        {(isSelected || isSelectedForCompare || isMcpHighlighted || isAgentWorking) && (
          <div
            data-testid={`artboard-selection-ring-${artboard.id}`}
            className={`pointer-events-none absolute inset-0 rounded-xl ${
              isAgentWorking && !isSelected ? 'oc-agent-halo' : ''
            }`}
            style={{
              boxShadow: isMcpHighlighted
                ? `0 0 0 ${ringPx}px var(--oc-sky-blue), 0 0 ${18 * invScale}px rgba(14, 165, 233, 0.42)`
                : isAgentWorking && !isSelected
                  ? undefined
                  : `0 0 0 ${ringPx}px var(--oc-accent), 0 0 ${16 * invScale}px rgba(14, 165, 233, 0.35)`,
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

        {isSingleSelected && !isLocked && !readOnly && toolMode === 'select' && (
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

        {!isVirtualized &&
          (openComments.length > 0 || pendingCommentPick?.artboardId === artboard.id) && (
            <div className="pointer-events-none absolute inset-0 overflow-visible z-10">
              {pendingCommentPick?.artboardId === artboard.id &&
                typeof pendingCommentPick.wPct === 'number' &&
                typeof pendingCommentPick.hPct === 'number' && (
                  <div
                    data-testid="pending-comment-region"
                    className="absolute rounded"
                    style={{
                      left: `${(pendingCommentPick.xPct / 100) * artboard.width}px`,
                      top: `${(pendingCommentPick.yPct / 100) * artboard.height}px`,
                      width: `${(pendingCommentPick.wPct / 100) * artboard.width}px`,
                      height: `${(pendingCommentPick.hPct / 100) * artboard.height}px`,
                      border: '1.5px solid var(--oc-accent)',
                      background: 'transparent',
                    }}
                  />
                )}

              {openComments.map((comment, idx) => {
                const resolved = pinPosMap.get(comment.id);
                const left = resolved ? resolved.left : (comment.xPct / 100) * artboard.width;
                const top = resolved ? resolved.top : (comment.yPct / 100) * artboard.height;
                const hasRegion = comment.wPct !== null && comment.hPct !== null;
                const regionWidth = hasRegion
                  ? (resolved?.width ?? ((comment.wPct ?? 0) / 100) * artboard.width)
                  : 0;
                const regionHeight = hasRegion
                  ? (resolved?.height ?? ((comment.hPct ?? 0) / 100) * artboard.height)
                  : 0;
                const resolvedBy = resolved ? resolved.resolvedBy : 'fallback';
                const isHighlighted =
                  highlightedCommentId === comment.id || activePinCommentId === comment.id;

                return (
                  <div key={comment.id}>
                    {hasRegion && (
                      <div
                        data-testid={`comment-region-${comment.id}`}
                        className="absolute rounded"
                        style={{
                          left: `${left}px`,
                          top: `${top}px`,
                          width: `${regionWidth}px`,
                          height: `${regionHeight}px`,
                          border: `1.5px solid ${
                            isHighlighted ? 'var(--oc-brand)' : 'var(--oc-accent)'
                          }`,
                          background: 'transparent',
                        }}
                      />
                    )}
                    <button
                      type="button"
                      data-testid={`comment-pin-${comment.id}`}
                      data-resolved-by={resolvedBy}
                      aria-label={`Comment pin ${idx + 1}: ${comment.body}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onMouseEnter={() => onHoverPinStart?.(comment)}
                      onMouseLeave={() => onHoverPinEnd?.()}
                      onClick={() => onSelectPin?.(comment)}
                      className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-full inline-flex items-center justify-center cursor-pointer transition-transform ${
                        isHighlighted ? 'scale-110' : 'hover:scale-105'
                      }`}
                      style={{
                        left: `${left}px`,
                        top: `${top}px`,
                      }}
                    >
                      <svg
                        width={isHighlighted ? 44 : 36}
                        height={isHighlighted ? 38 : 32}
                        viewBox="0 0 44 38"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M14.5 27.5h17a8.5 8.5 0 0 0 1.4-16.88A10.5 10.5 0 0 0 12.7 11.4 7.8 7.8 0 0 0 14.5 27.5Z"
                          fill={isHighlighted ? 'var(--oc-brand)' : 'var(--oc-surface)'}
                          stroke={isHighlighted ? '#ffffff' : 'var(--oc-sky-blue)'}
                          strokeWidth="1.8"
                          strokeLinejoin="round"
                        />
                        <circle
                          cx="10"
                          cy="31.5"
                          r="3"
                          fill={isHighlighted ? 'var(--oc-sky-blue)' : 'var(--oc-surface)'}
                          stroke={isHighlighted ? '#ffffff' : 'var(--oc-sky-blue)'}
                          strokeWidth="1.4"
                        />
                        {isHighlighted && (
                          <circle
                            cx="5.5"
                            cy="35.2"
                            r="1.7"
                            fill="var(--oc-brand)"
                            stroke="#ffffff"
                            strokeWidth="1.1"
                          />
                        )}
                        <text
                          x="22.5"
                          y="20.5"
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fill={isHighlighted ? '#ffffff' : 'var(--oc-accent)'}
                          fontSize="11.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, ui-monospace, monospace"
                        >
                          {idx + 1}
                        </text>
                      </svg>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
      </div>
    </div>
  );
});
