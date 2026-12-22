import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Artboard, Comment, CommentTag, PublicRuntimeConfig } from '../../shared/types.js';
import { useAnimatedPresence, useRetainedValue } from '../hooks/useAnimatedPresence.js';
import { computeVisibleBounds } from '../hooks/useAppStageHelpers.js';
import { filterEntitiesByPage, resolveFallbackPageId } from '../hooks/useBoardPages.js';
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
import { loadSharedTheme, saveSharedTheme } from '../lib/shared-theme.js';
import { applyThemeToDocument, type ResolvedUiTheme } from '../lib/ui-prefs.js';
import { ArtboardFrame } from './ArtboardFrame.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CanvasSectionsLayer } from './CanvasSectionsLayer.js';
import { CloudEmblem } from './CloudEmblem.js';
import { CommentPinPopover } from './CommentPinPopover.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import { FlowArrowsLayer } from './FlowArrowsLayer.js';
import { SharedAppPrototypePlayer } from './SharedAppPrototypePlayer.js';
import { SharedCommentsDrawer } from './SharedCommentsDrawer.js';
import { SharedViewerChrome } from './SharedViewerChrome.js';
import { SingleViewModal } from './SingleViewModal.js';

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

  const [sharedTheme, setSharedTheme] = useState<ResolvedUiTheme>(() => loadSharedTheme());
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [singleViewArtboardId, setSingleViewArtboardId] = useState<string | null>(null);
  const [commentMode, setCommentMode] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [pendingPick, setPendingPick] = useState<PendingCommentPick | null>(null);
  const [pendingAnchorOverride, setPendingAnchorOverride] = useState<{
    screenX: number;
    screenY: number;
  } | null>(null);
  const [appNavigateRequest, setAppNavigateRequest] = useState<{
    artboardId: string;
    nonce: number;
  } | null>(null);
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
  const safeInsetsRef = useRef<CameraSafeInsets>({ left: 48, top: 72, right: 48, bottom: 56 });
  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const pendingFocusCommentRef = useRef<Comment | null>(null);

  const isAppMode = viewMode === 'app' || viewMode === 'prototype';
  const canViewCanvas = payload
    ? payload.share.defaultMode === 'canvas' || payload.share.allowCanvas === true
    : false;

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
  } = useCamera(viewportSizeRef, safeInsetsRef, status === 'ready' && !isAppMode);

  const allArtboards = payload?.artboards ?? [];
  const pages = payload?.pages ?? [];
  const flowStarts = payload?.flowStarts ?? [];
  const flows = payload?.flows ?? [];
  const allSections = payload?.sections ?? [];
  const fonts = payload?.fonts ?? [];
  const allowComments = payload?.share.allowComments === true;
  const openCommentCount = useMemo(
    () => comments.filter((c) => c.status === 'open').length,
    [comments],
  );

  // Apply initial page from share configuration (falling back gracefully if deleted/null)
  const initializedPageRef = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || !payload || initializedPageRef.current) {
      return;
    }
    initializedPageRef.current = true;
    if (payload.pages.length === 0) {
      setActivePageId(null);
      return;
    }
    let nextPageId: string | null = null;
    if (payload.share.startFlowStartId) {
      const fs = payload.flowStarts.find((item) => item.id === payload.share.startFlowStartId);
      if (fs) {
        const startArt = payload.artboards.find((a) => a.id === fs.artboardId);
        if (startArt?.pageId && payload.pages.some((p) => p.id === startArt.pageId)) {
          nextPageId = startArt.pageId;
        }
      }
    }
    if (
      !nextPageId &&
      payload.share.startPageId &&
      payload.pages.some((p) => p.id === payload.share.startPageId)
    ) {
      nextPageId = payload.share.startPageId;
    }
    setActivePageId(resolveFallbackPageId(payload.pages, nextPageId));
  }, [status, payload]);

  const effectivePageId = useMemo(
    () => (pages.length > 0 ? resolveFallbackPageId(pages, activePageId) : null),
    [pages, activePageId],
  );

  const artboards = useMemo(
    () =>
      pages.length > 0 ? filterEntitiesByPage(allArtboards, pages, effectivePageId) : allArtboards,
    [allArtboards, pages, effectivePageId],
  );

  const sections = useMemo(
    () =>
      pages.length > 0 ? filterEntitiesByPage(allSections, pages, effectivePageId) : allSections,
    [allSections, pages, effectivePageId],
  );

  const handleToggleTheme = useCallback(() => {
    setSharedTheme((prev) => {
      const next: ResolvedUiTheme = prev === 'dark' ? 'light' : 'dark';
      saveSharedTheme(next);
      applyThemeToDocument(next);
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    syncCommentToolCursor(commentMode && allowComments);
    return () => syncCommentToolCursor(false);
  }, [commentMode, allowComments]);

  const artboardTitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of allArtboards) {
      map[a.id] = a.title;
    }
    return map;
  }, [allArtboards]);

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

  const handleToggleCommentMode = useCallback(() => {
    if (!allowComments || singleViewArtboardId) {
      return;
    }
    setCommentMode((prev) => {
      const next = !prev;
      syncCommentToolCursor(next);
      if (!next) {
        setPendingPick(null);
        setPendingAnchorOverride(null);
      }
      return next;
    });
  }, [allowComments, singleViewArtboardId]);

  const handleEscape = useCallback(() => {
    if (singleViewArtboardId) {
      return;
    }
    if (pendingPick) {
      setPendingPick(null);
      setPendingAnchorOverride(null);
      return;
    }
    if (effectiveCommentId) {
      clearAllPins();
      return;
    }
    if (commentMode) {
      setCommentMode(false);
      syncCommentToolCursor(false);
      return;
    }
    if (commentsOpen) {
      setCommentsOpen(false);
      return;
    }
    if (isAppMode && canViewCanvas) {
      setViewMode('canvas');
    }
  }, [
    canViewCanvas,
    clearAllPins,
    commentMode,
    commentsOpen,
    effectiveCommentId,
    isAppMode,
    pendingPick,
    setViewMode,
    singleViewArtboardId,
  ]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as Partial<IframeBridgeEvent> | null;
      if (
        !data ||
        typeof data !== 'object' ||
        typeof data.type !== 'string' ||
        typeof data.artboardId !== 'string'
      ) {
        return;
      }
      const expectedIframe = iframeRefs.current.get(data.artboardId);
      if (!expectedIframe || event.source !== expectedIframe.contentWindow) {
        return;
      }
      if (data.type === 'oc:ready') {
        broadcastMode();
        return;
      }
      if (data.type === 'oc:comment-escape') {
        handleEscape();
        return;
      }
      if (data.type === 'oc:comment-toggle') {
        handleToggleCommentMode();
        return;
      }
      if (
        data.type === 'oc:wheel-zoom' &&
        typeof data.deltaY === 'number' &&
        typeof data.clientX === 'number' &&
        typeof data.clientY === 'number'
      ) {
        const iframeRect = expectedIframe.getBoundingClientRect();
        const parentClientX = iframeRect.left + data.clientX * zoomRef.current;
        const parentClientY = iframeRect.top + data.clientY * zoomRef.current;
        const deltaMode = typeof data.deltaMode === 'number' ? data.deltaMode : 0;
        const deltaPx =
          deltaMode === 1 ? data.deltaY * 16 : deltaMode === 2 ? data.deltaY * 100 : data.deltaY;
        const clamped = Math.max(-100, Math.min(100, deltaPx));
        const sensitivity = deltaMode === 0 ? 0.007 : 0.0045;
        const factor = Math.exp(-clamped * sensitivity);
        applyZoomAtClientPoint(parentClientX, parentClientY, factor);
        return;
      }
      if (data.type === 'oc:pin-positions' && Array.isArray(data.positions)) {
        const { artboardId, positions } = data;
        setPinPositionsByArtboard((prev) => ({
          ...prev,
          [artboardId]: positions,
        }));
        return;
      }
      if (
        data.type === 'oc:element-picked' &&
        allowComments &&
        typeof data.selector === 'string' &&
        typeof data.xPct === 'number' &&
        typeof data.yPct === 'number'
      ) {
        const art = allArtboards.find((a) => a.id === data.artboardId);
        const pick: PendingCommentPick = {
          artboardId: data.artboardId,
          artboardTitle: artboardTitles[data.artboardId] ?? 'Screen',
          selector: data.selector,
          elementSnippet: typeof data.elementSnippet === 'string' ? data.elementSnippet : '',
          xPct: data.xPct,
          yPct: data.yPct,
          wPct: null,
          hPct: null,
        };
        if (art) {
          const worldX = art.x + (data.xPct / 100) * art.width;
          const worldY = art.y + (data.yPct / 100) * art.height;
          void focusWorldPoint(worldX, worldY, 1.0).then((ok) => {
            if (ok) {
              setPendingAnchorOverride(null);
              setPendingPick(pick);
            }
          });
        } else {
          setPendingAnchorOverride(null);
          setPendingPick(pick);
        }
        return;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    allArtboards,
    allowComments,
    applyZoomAtClientPoint,
    artboardTitles,
    broadcastMode,
    focusWorldPoint,
    handleEscape,
    handleToggleCommentMode,
    zoomRef,
  ]);

  const fittedInitialRef = useRef(false);
  useEffect(() => {
    if (status === 'ready' && !isAppMode && artboards.length > 0 && !fittedInitialRef.current) {
      fittedInitialRef.current = true;
      fitArtboards(artboards, true);
    }
  }, [status, isAppMode, artboards, fitArtboards]);

  // Execute deferred comment focus after switching from App mode back to Canvas mode
  useEffect(() => {
    const pending = pendingFocusCommentRef.current;
    if (!pending || isAppMode) {
      return;
    }
    const target = allArtboards.find((a) => a.id === pending.artboardId);
    if (!target) {
      pendingFocusCommentRef.current = null;
      return;
    }
    pendingFocusCommentRef.current = null;
    const resolved = (pinPositionsByArtboard[target.id] ?? EMPTY_PINS).find(
      (p) => p.id === pending.id,
    );
    const localX = resolved ? resolved.left : (pending.xPct / 100) * target.width;
    const localY = resolved ? resolved.top : (pending.yPct / 100) * target.height;
    void focusWorldPoint(target.x + localX, target.y + localY, 0.9, {
      forcePan: true,
    });
  }, [allArtboards, focusWorldPoint, isAppMode, pinPositionsByArtboard]);

  useEffect(() => {
    const updateSize = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    if (status !== 'ready' || singleViewArtboardId) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) {
        return;
      }
      const target = e.target;
      const isTyping =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.key === 'Escape') {
        e.preventDefault();
        handleEscape();
        return;
      }
      if (
        !isTyping &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'c' &&
        allowComments
      ) {
        e.preventDefault();
        handleToggleCommentMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [allowComments, handleEscape, handleToggleCommentMode, singleViewArtboardId, status]);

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
    suspended: isAppMode || Boolean(singleViewArtboardId),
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
      setPendingPick(null);
      setPendingAnchorOverride(null);
      setActiveCommentId(c.id);
      const target = allArtboards.find((a) => a.id === c.artboardId);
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
    [allArtboards, focusWorldPoint, pinPositionsByArtboard, setActiveCommentId],
  );

  const activeGuestPopoverCoords = useMemo(() => {
    if (!activeGuestComment || isAppMode) return null;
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
    isAppMode,
    artboards,
    pinPositionsByArtboard,
    camera.panX,
    camera.panY,
    camera.zoom,
  ]);

  const pendingPopoverCoords = useMemo(() => {
    if (!pendingPick) return null;
    if (pendingAnchorOverride) {
      return pendingAnchorOverride;
    }
    const target = allArtboards.find((a) => a.id === pendingPick.artboardId);
    if (!target) return { screenX: viewportSize.width / 2, screenY: viewportSize.height / 2 };
    const localX = (pendingPick.xPct / 100) * target.width;
    const localY = (pendingPick.yPct / 100) * target.height;
    return {
      screenX: camera.panX + (target.x + localX) * camera.zoom,
      screenY: camera.panY + (target.y + localY) * camera.zoom,
    };
  }, [
    pendingPick,
    pendingAnchorOverride,
    allArtboards,
    camera.panX,
    camera.panY,
    camera.zoom,
    viewportSize.width,
    viewportSize.height,
  ]);

  const activeGuestPopoverOpen = Boolean(
    allowComments && activeGuestComment && activeGuestPopoverCoords && !singleViewArtboardId,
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

  const handleSelectPage = useCallback(
    (nextPageId: string) => {
      setActivePageId(nextPageId);
      setPendingPick(null);
      setPendingAnchorOverride(null);
      clearAllPins();
      const nextArtboards = filterEntitiesByPage(allArtboards, pages, nextPageId);
      if (nextArtboards.length > 0 && !isAppMode) {
        fitArtboards(nextArtboards, true);
      }
    },
    [allArtboards, clearAllPins, fitArtboards, isAppMode, pages],
  );

  const handleSubmitPendingComment = useCallback(
    async (commentBody: string, name: string, tag?: CommentTag | null) => {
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
          ...(tag ? { tag } : {}),
        },
        name,
      );
      setPendingPick(null);
      setPendingAnchorOverride(null);
      setActiveCommentId(created.id);
    },
    [pendingPick, setActiveCommentId, submitComment],
  );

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

  return (
    <div
      data-testid="shared-board-viewer"
      className="relative w-screen h-screen overflow-hidden select-none"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <SharedViewerChrome
        boardName={payload.board.name}
        pages={pages}
        activePageId={effectivePageId}
        onSelectPage={handleSelectPage}
        isAppMode={isAppMode}
        canViewCanvas={canViewCanvas}
        hasArtboards={allArtboards.length > 0}
        onSelectMode={(mode) => {
          setPendingPick(null);
          setPendingAnchorOverride(null);
          setSingleViewArtboardId(null);
          if (mode === 'app') {
            setCommentMode(false);
          }
          setViewMode(mode);
        }}
        theme={sharedTheme}
        onToggleTheme={handleToggleTheme}
        allowComments={allowComments}
        commentMode={commentMode}
        onToggleCommentMode={handleToggleCommentMode}
        openCommentCount={openCommentCount}
        commentsOpen={commentsOpen}
        onToggleCommentsDrawer={() => setCommentsOpen((prev) => !prev)}
        zoom={camera.zoom}
        zoomPercentRef={zoomPercentRef}
        onZoomIn={() =>
          applyZoomAtClientPoint(viewportSize.width / 2, viewportSize.height / 2, 1.15)
        }
        onZoomOut={() =>
          applyZoomAtClientPoint(viewportSize.width / 2, viewportSize.height / 2, 0.85)
        }
      />

      {isAppMode ? (
        <SharedAppPrototypePlayer
          boardTokensCss={payload.board.tokensCss}
          boardFonts={fonts}
          pages={pages}
          flowStarts={flowStarts}
          artboards={allArtboards}
          flows={flows}
          legacyStartArtboardId={payload.board.prototypeStartArtboardId}
          startPageId={payload.share.startPageId}
          startFlowStartId={payload.share.startFlowStartId}
          vendorBaseUrl={window.location.origin}
          assetBaseUrl={runtimeConfig.assetBaseUrl}
          cloudCsp={runtimeConfig.capabilities.cloudCsp}
          commentMode={commentMode && allowComments}
          allowComments={allowComments}
          navigateRequest={appNavigateRequest}
          onPickElement={(pick, anchor) => {
            setPendingPick(pick);
            setPendingAnchorOverride(anchor);
          }}
          onEscape={handleEscape}
          onToggleCommentMode={allowComments ? handleToggleCommentMode : undefined}
        />
      ) : (
        <div
          ref={canvasViewportRef}
          data-testid="shared-canvas-viewport"
          onPointerDown={(e) => {
            if (e.button === 0) {
              setActiveCommentId(null);
              setPendingPick(null);
              setPendingAnchorOverride(null);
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
                onOpenSingleView={(a) => setSingleViewArtboardId(a.id)}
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

      {/* Read-only Single View modal on /s/:token Canvas */}
      {!isAppMode && singleViewArtboardId && (
        <SingleViewModal
          artboards={artboards.length > 0 ? artboards : allArtboards}
          activeArtboardId={singleViewArtboardId}
          boardTokensCss={payload.board.tokensCss}
          boardFonts={fonts}
          vendorBaseUrl={window.location.origin}
          assetBaseUrl={runtimeConfig.assetBaseUrl}
          cloudCsp={runtimeConfig.capabilities.cloudCsp}
          readOnly
          onSelectArtboard={(id) => setSingleViewArtboardId(id)}
          onClose={() => setSingleViewArtboardId(null)}
        />
      )}

      {/* Inline comment composer (Canvas and Interactive Prototype modes) */}
      {allowComments && pendingPick && pendingPopoverCoords && !singleViewArtboardId && (
        <CommentPinPopover
          pendingPick={pendingPick}
          artboardTitle={pendingPick.artboardTitle}
          screenX={pendingPopoverCoords.screenX}
          screenY={pendingPopoverCoords.screenY}
          authorName={authorName}
          onChangeAuthorName={setAuthorName}
          requireAuthorName
          onSubmitPending={async ({ body, tag }) => {
            await handleSubmitPendingComment(body, authorName.trim(), tag);
          }}
          onCancelPending={() => {
            setPendingPick(null);
            setPendingAnchorOverride(null);
          }}
          onResolve={NOOP}
          onCopyPrompt={NOOP}
          onDelete={NOOP}
          onClose={() => {
            setPendingPick(null);
            setPendingAnchorOverride(null);
          }}
        />
      )}

      {/* Existing comment pin preview popover */}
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

      {allowComments && !singleViewArtboardId && (
        <SharedCommentsDrawer
          open={commentsOpen}
          comments={comments}
          artboardTitles={artboardTitles}
          authorName={authorName}
          onChangeAuthorName={setAuthorName}
          pendingPick={null}
          onSubmitPending={handleSubmitPendingComment}
          onCancelPending={() => {
            setPendingPick(null);
            setPendingAnchorOverride(null);
          }}
          onSelectComment={(comment) => {
            setPendingPick(null);
            setPendingAnchorOverride(null);
            const target = allArtboards.find((a) => a.id === comment.artboardId);
            if (!target) {
              return;
            }
            if (!canViewCanvas && isAppMode) {
              // Locked Interactive Prototype: stay in App mode and navigate to the commented screen in place
              setAppNavigateRequest((prev) => ({
                artboardId: target.id,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
              setCommentsOpen(false);
              return;
            }
            setActiveCommentId(comment.id);
            if (target.pageId && pages.some((p) => p.id === target.pageId)) {
              setActivePageId(target.pageId);
            }
            if (isAppMode) {
              pendingFocusCommentRef.current = comment;
              setViewMode('canvas');
            } else {
              const resolved = (pinPositionsByArtboard[target.id] ?? EMPTY_PINS).find(
                (p) => p.id === comment.id,
              );
              const localX = resolved ? resolved.left : (comment.xPct / 100) * target.width;
              const localY = resolved ? resolved.top : (comment.yPct / 100) * target.height;
              void focusWorldPoint(target.x + localX, target.y + localY, 0.9, {
                forcePan: true,
              });
            }
          }}
          onClose={() => {
            setCommentsOpen(false);
            setPendingPick(null);
            setPendingAnchorOverride(null);
          }}
        />
      )}
    </div>
  );
}
