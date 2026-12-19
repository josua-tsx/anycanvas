import { MessageSquare, Minus, Plus } from 'lucide-react';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Artboard, Board, Comment, PublicRuntimeConfig } from '../../shared/types.js';
import { useAnimatedPresence, useRetainedValue } from '../hooks/useAnimatedPresence.js';
import { computeVisibleBounds } from '../hooks/useAppStageHelpers.js';
import { type CameraSafeInsets, useCamera } from '../hooks/useCamera.js';
import { useCanvasVirtualization } from '../hooks/useCanvasVirtualization.js';
import { useCommentPinHover } from '../hooks/useCommentPinHover.js';
import { useCompiledArtboardCss } from '../hooks/useCompiledArtboardCss.js';
import { useSharedBoard } from '../hooks/useSharedBoard.js';
import { VIRTUALIZATION_OVERSCAN_PX } from '../lib/canvas-virtualization.js';
import {
  type IframeBridgeEvent,
  postToIframe,
  type ResolvedPinPosition,
  syncCommentToolCursor,
} from '../lib/iframe-bridge.js';
import { ArtboardFrame } from './ArtboardFrame.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CanvasSectionsLayer } from './CanvasSectionsLayer.js';
import { CloudEmblem } from './CloudEmblem.js';
import { CommentPinPopover } from './CommentPinPopover.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import { FlowArrowsLayer } from './FlowArrowsLayer.js';
import { PrototypePlayer } from './PrototypePlayer.js';
import { SharedCommentsDrawer } from './SharedCommentsDrawer.js';

const EMPTY_COMMENTS: Comment[] = [];
const EMPTY_PINS: ResolvedPinPosition[] = [];
const EMPTY_FLOW_STATUS: Record<string, boolean> = {};
const EMPTY_PREVIEW_HTML: Record<string, string> = {};
const NOOP = () => {};
const NOOP_ASYNC = async () => {};

export interface SharedBoardViewerProps {
  token: string;
  runtimeConfig: PublicRuntimeConfig;
}

export function SharedBoardViewer({ token, runtimeConfig }: SharedBoardViewerProps) {
  const {
    status,
    payload,
    viewMode,
    setViewMode,
    comments,
    authorName,
    setAuthorName,
    submitComment,
  } = useSharedBoard(token);

  const [commentMode, setCommentMode] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [pendingPick, setPendingPick] = useState<PendingCommentPick | null>(null);
  const {
    setPinnedCommentId: setActiveCommentId,
    effectiveCommentId: rawEffectiveCommentId,
    handlePinHoverStart,
    handlePinHoverEnd,
    handlePopoverHoverStart,
    clearAllPins,
  } = useCommentPinHover();
  const effectiveCommentId = pendingPick ? null : rawEffectiveCommentId;
  const [pinPositionsByArtboard, setPinPositionsByArtboard] = useState<
    Record<string, ResolvedPinPosition[]>
  >({});
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 800 });
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;
  const safeInsetsRef = useRef<CameraSafeInsets>({ left: 48, top: 80, right: 48, bottom: 48 });
  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map());

  const {
    camera,
    cameraRef,
    zoomRef,
    canvasViewportRef,
    canvasSurfaceRef,
    zoomPercentRef,
    applyCameraToDom,
    commitCamera,
    focusWorldPoint,
    fitArtboards,
    applyZoomAtClientPoint,
  } = useCamera(viewportSizeRef, safeInsetsRef, status === 'ready' && viewMode === 'canvas');

  const artboards = payload?.artboards ?? [];
  const flows = payload?.flows ?? [];
  const sections = payload?.sections ?? [];
  const fonts = payload?.fonts ?? [];
  const allowComments = payload?.share.allowComments === true;

  useLayoutEffect(() => {
    syncCommentToolCursor(commentMode && allowComments);
    return () => syncCommentToolCursor(false);
  }, [commentMode, allowComments]);

  const artboardTitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of artboards) {
      map[a.id] = a.title;
    }
    return map;
  }, [artboards]);

  const openCommentsByArtboard = useMemo(() => {
    const map: Record<string, Comment[]> = {};
    for (const c of comments) {
      if (c.status !== 'open') {
        continue;
      }
      if (!map[c.artboardId]) {
        map[c.artboardId] = [];
      }
      map[c.artboardId]!.push(c);
    }
    return map;
  }, [comments]);

  const broadcastMode = useCallback(() => {
    const mode = commentMode && allowComments ? 'comment' : 'select';
    for (const [artboardId, iframe] of iframeRefs.current) {
      const openForArtboard = openCommentsByArtboard[artboardId] ?? EMPTY_COMMENTS;
      postToIframe(iframe.contentWindow, {
        type: 'oc:set-mode',
        mode,
        comments: openForArtboard.map((c, idx) => ({
          id: c.id,
          selector: c.selector,
          xPct: c.xPct,
          yPct: c.yPct,
          wPct: c.wPct,
          hPct: c.hPct,
          index: idx + 1,
        })),
        highlightedCommentId: effectiveCommentId,
      });
    }
  }, [commentMode, allowComments, openCommentsByArtboard, effectiveCommentId]);

  const registerIframe = useCallback((artboardId: string, el: HTMLIFrameElement | null) => {
    if (el) {
      iframeRefs.current.set(artboardId, el);
    } else {
      iframeRefs.current.delete(artboardId);
    }
  }, []);

  useLayoutEffect(() => {
    broadcastMode();
  }, [broadcastMode]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as IframeBridgeEvent | undefined;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
        return;
      }
      if (data.type === 'oc:ready') {
        broadcastMode();
        return;
      }
      if (data.type === 'oc:pin-positions') {
        setPinPositionsByArtboard((prev) => ({
          ...prev,
          [data.artboardId]: data.positions,
        }));
        return;
      }
      if (data.type === 'oc:element-picked' && allowComments) {
        setPendingPick({
          artboardId: data.artboardId,
          artboardTitle: artboardTitles[data.artboardId] ?? 'Screen',
          selector: data.selector,
          elementSnippet: data.elementSnippet,
          xPct: data.xPct,
          yPct: data.yPct,
          wPct: null,
          hPct: null,
        });
        setCommentsOpen(true);
        return;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [allowComments, artboardTitles, broadcastMode]);

  const fittedInitialRef = useRef(false);
  useEffect(() => {
    if (status === 'ready' && artboards.length > 0 && !fittedInitialRef.current) {
      fittedInitialRef.current = true;
      fitArtboards(artboards, true);
    }
  }, [status, artboards, fitArtboards]);

  useEffect(() => {
    const updateSize = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    if (!effectiveCommentId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearAllPins();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearAllPins, effectiveCommentId]);

  const activeGuestComment = useMemo(
    () => (effectiveCommentId ? (comments.find((c) => c.id === effectiveCommentId) ?? null) : null),
    [effectiveCommentId, comments],
  );

  const visibleBounds = useMemo(
    () => computeVisibleBounds(camera, viewportSize, VIRTUALIZATION_OVERSCAN_PX),
    [camera, viewportSize],
  );
  const viewportCenter = useMemo(
    () => ({
      x: (viewportSize.width / 2 - camera.panX) / Math.max(camera.zoom, 0.1),
      y: (viewportSize.height / 2 - camera.panY) / Math.max(camera.zoom, 0.1),
    }),
    [camera, viewportSize],
  );
  const sharedPinnedIds = useMemo(() => {
    const ids: string[] = [];
    if (pendingPick?.artboardId) ids.push(pendingPick.artboardId);
    if (activeGuestComment?.artboardId) ids.push(activeGuestComment.artboardId);
    return ids;
  }, [pendingPick?.artboardId, activeGuestComment?.artboardId]);

  const sharedThumbnailAvailableIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of artboards) {
      if (a.thumbnailUrl) {
        set.add(a.id);
      }
    }
    return set;
  }, [artboards]);

  const { liveArtboardIds, mountedArtboardIds, promoteArtboard } = useCanvasVirtualization({
    artboards,
    visibleBounds,
    viewportCenter,
    hardPinnedIds: sharedPinnedIds,
    suspended: viewMode === 'prototype',
    zoom: camera.zoom,
    thumbnailAvailableIds: sharedThumbnailAvailableIds,
  });

  const buildSharedCompiledCssUrl = useCallback(
    (artboardId: string, versionId: string) =>
      `/api/shares/${encodeURIComponent(token)}/artboards/${encodeURIComponent(artboardId)}/compiled-css?v=${encodeURIComponent(versionId)}&cv=1`,
    [token],
  );

  const { hydratedArtboardIds, pendingCssArtboardIds, precompiledCssByArtboardId } =
    useCompiledArtboardCss({
      artboards,
      liveArtboardIds,
      mountedArtboardIds,
      toolMode: commentMode && allowComments ? 'comment' : 'select',
      previewHtmlByArtboardId: EMPTY_PREVIEW_HTML,
      buildUrl: buildSharedCompiledCssUrl,
    });

  const handleSelectPin = useCallback(
    (c: Comment) => {
      setActiveCommentId(c.id);
      const target = artboards.find((a) => a.id === c.artboardId);
      if (target) {
        const resolved = (pinPositionsByArtboard[target.id] ?? EMPTY_PINS).find(
          (p) => p.id === c.id,
        );
        const localX = resolved ? resolved.left : (c.xPct / 100) * target.width;
        const localY = resolved ? resolved.top : (c.yPct / 100) * target.height;
        void focusWorldPoint(target.x + localX, target.y + localY, 0.85, {
          forcePan: true,
        });
      }
    },
    [artboards, focusWorldPoint, pinPositionsByArtboard, setActiveCommentId],
  );

  const activeGuestPopoverCoords = useMemo(() => {
    if (!activeGuestComment) return null;
    const target = artboards.find((a) => a.id === activeGuestComment.artboardId);
    if (!target) return null;
    const resolved = (pinPositionsByArtboard[target.id] ?? EMPTY_PINS).find(
      (p) => p.id === activeGuestComment.id,
    );
    const localX = resolved ? resolved.left : (activeGuestComment.xPct / 100) * target.width;
    const localY = resolved ? resolved.top : (activeGuestComment.yPct / 100) * target.height;
    return {
      screenX: camera.panX + (target.x + localX) * camera.zoom,
      screenY: camera.panY + (target.y + localY) * camera.zoom,
    };
  }, [
    activeGuestComment,
    artboards,
    pinPositionsByArtboard,
    camera.panX,
    camera.panY,
    camera.zoom,
  ]);

  const activeGuestPopoverOpen = Boolean(
    allowComments && activeGuestComment && activeGuestPopoverCoords,
  );
  const guestPopoverPresence = useAnimatedPresence(activeGuestPopoverOpen, 150);
  const retainedGuestComment = useRetainedValue(activeGuestComment);
  const retainedGuestCoords = useRetainedValue(activeGuestPopoverCoords);

  const panRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(
    null,
  );

  useEffect(() => {
    const onMove = (e: globalThis.PointerEvent) => {
      const p = panRef.current;
      if (!p) {
        return;
      }
      applyCameraToDom({
        panX: p.panX + (e.clientX - p.startX),
        panY: p.panY + (e.clientY - p.startY),
        zoom: zoomRef.current,
      });
    };
    const onUp = () => {
      if (!panRef.current) {
        return;
      }
      panRef.current = null;
      commitCamera(cameraRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [applyCameraToDom, commitCamera, cameraRef, zoomRef]);

  if (status === 'loading') {
    return (
      <div
        data-testid="shared-board-loading"
        className="min-h-screen w-full flex items-center justify-center text-[13px]"
        style={{ background: 'var(--oc-bg)', color: 'var(--oc-text-muted)' }}
      >
        Loading shared board...
      </div>
    );
  }

  if (status === 'unavailable' || !payload) {
    return (
      <div
        data-testid="shared-board-unavailable"
        className="min-h-screen w-full flex flex-col items-center justify-center gap-3 px-6 text-center"
        style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
      >
        <CloudEmblem variant="tile" size={36} />
        <h1 className="text-lg font-semibold">Share link unavailable</h1>
        <p className="text-[13px] max-w-sm" style={{ color: 'var(--oc-text-muted)' }}>
          This share link has been disabled, rotated, or does not exist.
        </p>
      </div>
    );
  }

  const viewerBoard: Board = {
    id: payload.board.id,
    name: payload.board.name,
    designMd: '',
    linkedDesignMdPath: null,
    tokensCss: payload.board.tokensCss,
    designSkillId: 'neutral',
    decidedArtboardId: null,
    prototypeStartArtboardId: payload.board.prototypeStartArtboardId,
    createdAt: '',
    updatedAt: '',
  };

  return (
    <div
      data-testid="shared-board-viewer"
      className="relative w-screen h-screen overflow-hidden select-none"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <header
        data-testid="shared-viewer-topbar"
        className="oc-glass-pill fixed top-4 left-4 right-4 z-40 h-11 px-3 rounded-full flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2 min-w-0">
          <CloudEmblem variant="tile" size={24} />
          <span className="text-[13px] font-semibold truncate">{payload.board.name}</span>
          <span
            className="hidden sm:inline-flex text-[10.5px] px-2 py-0.5 rounded-full font-medium"
            style={{
              background: 'var(--oc-surface-2)',
              color: 'var(--oc-text-muted)',
              border: '1px solid var(--oc-border)',
            }}
          >
            Shared via Open Canvas
          </span>
        </div>

        <div
          role="group"
          aria-label="Shared view mode"
          className="inline-flex items-center gap-0.5 p-0.5 rounded-full"
          style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
        >
          <button
            type="button"
            data-testid="shared-mode-canvas-btn"
            aria-pressed={viewMode === 'canvas'}
            onClick={() => setViewMode('canvas')}
            className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer transition-colors"
            style={{
              background: viewMode === 'canvas' ? 'var(--oc-active-row-bg)' : 'transparent',
              color: viewMode === 'canvas' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            Canvas
          </button>
          <button
            type="button"
            data-testid="shared-mode-prototype-btn"
            aria-pressed={viewMode === 'prototype'}
            disabled={artboards.length === 0}
            onClick={() => {
              setCommentMode(false);
              setViewMode('prototype');
            }}
            className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer transition-colors disabled:opacity-40"
            style={{
              background: viewMode === 'prototype' ? 'var(--oc-active-row-bg)' : 'transparent',
              color: viewMode === 'prototype' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            Prototype
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {viewMode === 'canvas' && (
            <div className="hidden sm:inline-flex items-center gap-1 mr-1">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() =>
                  applyZoomAtClientPoint(viewportSize.width / 2, viewportSize.height / 2, 0.85)
                }
                className="oc-icon-orb !w-7 !h-7"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span
                ref={zoomPercentRef}
                className="text-[11px] font-mono w-10 text-center"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                {Math.round(camera.zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() =>
                  applyZoomAtClientPoint(viewportSize.width / 2, viewportSize.height / 2, 1.15)
                }
                className="oc-icon-orb !w-7 !h-7"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          )}

          {allowComments && (
            <>
              <button
                type="button"
                data-testid="shared-comment-mode-btn"
                aria-pressed={commentMode}
                onClick={() => {
                  setCommentMode((prev) => {
                    const next = !prev;
                    syncCommentToolCursor(next && allowComments);
                    return next;
                  });
                }}
                className="h-8 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  background: commentMode ? 'var(--oc-accent)' : 'var(--oc-surface-2)',
                  color: commentMode ? '#fff' : 'var(--oc-text)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>{commentMode ? 'Commenting' : 'Comment'}</span>
              </button>
              <button
                type="button"
                data-testid="shared-comments-toggle-btn"
                onClick={() => setCommentsOpen((prev) => !prev)}
                className="h-8 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  color: 'var(--oc-text)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <span>Comments ({comments.filter((c) => c.status === 'open').length})</span>
              </button>
            </>
          )}
        </div>
      </header>

      {viewMode === 'prototype' ? (
        <PrototypePlayer
          board={viewerBoard}
          artboards={artboards}
          flows={flows}
          selectedArtboardIds={[]}
          loadedBoardId={viewerBoard.id}
          boardFonts={fonts}
          vendorBaseUrl={window.location.origin}
          assetBaseUrl={runtimeConfig.assetBaseUrl}
          cloudCsp={runtimeConfig.capabilities.cloudCsp}
          sidebarOpen={false}
          onToggleSidebar={NOOP}
          onTogglePrototypeStart={NOOP}
          onWireFlows={NOOP}
          onExit={() => setViewMode('canvas')}
          commentMode={commentMode && allowComments}
          readOnly
        />
      ) : (
        <div
          ref={canvasViewportRef}
          data-testid="shared-canvas-viewport"
          onPointerDown={(e) => {
            if (e.button === 0) {
              setActiveCommentId(null);
              panRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                panX: cameraRef.current.panX,
                panY: cameraRef.current.panY,
              };
            }
          }}
          className={`relative w-full h-full ${
            commentMode && allowComments
              ? 'oc-comment-cursor'
              : 'cursor-grab active:cursor-grabbing'
          }`}
          style={
            {
              '--oc-zoom': camera.zoom,
            } as CSSProperties
          }
        >
          <CanvasAtmosphere />
          <div
            ref={canvasSurfaceRef}
            style={{
              transform: `translate3d(${camera.panX}px, ${camera.panY}px, 0) scale(${camera.zoom})`,
              transformOrigin: '0 0',
              position: 'absolute',
              inset: 0,
            }}
          >
            <CanvasSectionsLayer
              sections={sections}
              artboards={artboards}
              selectedSectionId={null}
              zoom={camera.zoom}
              invZoom={1 / camera.zoom}
              editingSectionId={null}
              sectionDraftTitle=""
              onSelectSection={NOOP}
              onStartDrag={NOOP}
              onStartResize={NOOP}
              onBeginEdit={NOOP}
              onChangeDraftTitle={NOOP}
              onCommitEdit={NOOP}
              onCancelEdit={NOOP}
              onDeleteSection={NOOP}
            />
            {artboards.map((artboard: Artboard) => (
              <ArtboardFrame
                key={artboard.id}
                artboard={artboard}
                boardTokensCss={payload.board.tokensCss}
                boardFonts={fonts}
                vendorBaseUrl={window.location.origin}
                assetBaseUrl={runtimeConfig.assetBaseUrl}
                cloudCsp={runtimeConfig.capabilities.cloudCsp}
                zoom={camera.zoom}
                toolMode={commentMode && allowComments ? 'comment' : 'select'}
                isVirtualized={!hydratedArtboardIds.has(artboard.id)}
                precompiledTailwindCss={precompiledCssByArtboardId[artboard.id]}
                isCssPending={pendingCssArtboardIds.has(artboard.id)}
                onPromoteArtboard={promoteArtboard}
                isInteracting={false}
                isSelected={false}
                isSingleSelected={false}
                isLocked={false}
                readOnly
                isSelectedForCompare={false}
                openComments={openCommentsByArtboard[artboard.id] ?? EMPTY_COMMENTS}
                pinPositions={pinPositionsByArtboard[artboard.id] ?? EMPTY_PINS}
                pendingCommentPick={pendingPick?.artboardId === artboard.id ? pendingPick : null}
                activePinCommentId={effectiveCommentId}
                registerIframe={registerIframe}
                onStartDrag={NOOP}
                onStartResize={NOOP}
                onRenameTitle={NOOP_ASYNC}
                onContextMenu={NOOP}
                onOpenSingleView={NOOP}
                onOpenAudit={NOOP}
                onRevertPrevious={NOOP}
                onSelectPin={handleSelectPin}
                onHoverPinStart={handlePinHoverStart}
                onHoverPinEnd={handlePinHoverEnd}
              />
            ))}
            <FlowArrowsLayer
              artboards={artboards}
              flows={flows}
              selectedArtboardIds={[]}
              selectedFlowId={null}
              flowSelectorStatusById={EMPTY_FLOW_STATUS}
              toolMode="select"
              visible={false}
              onSelectFlow={NOOP}
            />
          </div>
        </div>
      )}

      {guestPopoverPresence.mounted && retainedGuestComment && retainedGuestCoords && (
        <CommentPinPopover
          readOnly
          comment={retainedGuestComment}
          artboardTitle={artboardTitles[retainedGuestComment.artboardId] ?? 'Screen'}
          screenX={retainedGuestCoords.screenX}
          screenY={retainedGuestCoords.screenY}
          presenceState={guestPopoverPresence.state}
          onResolve={NOOP}
          onCopyPrompt={NOOP}
          onDelete={NOOP}
          onClose={clearAllPins}
          onPopoverMouseEnter={handlePopoverHoverStart}
          onPopoverMouseLeave={handlePinHoverEnd}
        />
      )}

      {allowComments && (
        <SharedCommentsDrawer
          open={commentsOpen}
          comments={comments}
          artboardTitles={artboardTitles}
          authorName={authorName}
          onChangeAuthorName={setAuthorName}
          pendingPick={pendingPick}
          onSubmitPending={async (commentBody, name) => {
            if (!pendingPick) {
              return;
            }
            const created = await submitComment(
              {
                artboardId: pendingPick.artboardId,
                selector: pendingPick.selector,
                elementSnippet: pendingPick.elementSnippet,
                xPct: pendingPick.xPct,
                yPct: pendingPick.yPct,
                wPct: pendingPick.wPct,
                hPct: pendingPick.hPct,
                body: commentBody,
              },
              name,
            );
            setPendingPick(null);
            setActiveCommentId(created.id);
          }}
          onCancelPending={() => setPendingPick(null)}
          onSelectComment={(comment) => {
            setActiveCommentId(comment.id);
            const target = artboards.find((a) => a.id === comment.artboardId);
            if (target) {
              setViewMode('canvas');
              focusWorldPoint(
                target.x + (comment.xPct / 100) * target.width,
                target.y + (comment.yPct / 100) * target.height,
                1.0,
                { forcePan: true },
              );
            }
          }}
          onClose={() => {
            setCommentsOpen(false);
            setPendingPick(null);
          }}
        />
      )}
    </div>
  );
}
