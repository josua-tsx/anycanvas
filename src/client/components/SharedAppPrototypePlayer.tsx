import { ArrowLeft, Maximize2, Monitor, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type { Artboard, BoardFlowStart, BoardFont, BoardPage, Flow } from '../../shared/types.js';
import { filterEntitiesByPage, resolveFallbackPageId } from '../hooks/useBoardPages.js';
import {
  buildIframeBridgeScript,
  type IframeBridgeEvent,
  postToIframe,
} from '../lib/iframe-bridge.js';
import { clusterPrototypeFlows, resolveInitialPrototypeScreen } from '../lib/prototype-flows.js';
import { type LiveWidthMode, resolveDefaultLiveWidthMode } from '../lib/single-view-layout.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import { OcSelect } from './OcSelect.js';

export interface SharedAppPrototypePlayerProps {
  boardTokensCss: string;
  boardFonts: BoardFont[];
  pages: BoardPage[];
  flowStarts: BoardFlowStart[];
  artboards: Artboard[];
  flows: Flow[];
  legacyStartArtboardId: string | null;
  startPageId: string | null;
  startFlowStartId: string | null;
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  commentMode: boolean;
  allowComments: boolean;
  navigateRequest?: { artboardId: string; nonce: number } | null;
  onPickElement?: (pick: PendingCommentPick, anchor: { screenX: number; screenY: number }) => void;
  onEscape?: () => void;
  onToggleCommentMode?: () => void;
}

export function SharedAppPrototypePlayer({
  boardTokensCss,
  boardFonts,
  pages,
  flowStarts,
  artboards,
  flows,
  legacyStartArtboardId,
  startPageId,
  startFlowStartId,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  commentMode,
  allowComments,
  navigateRequest = null,
  onPickElement,
  onEscape,
  onToggleCommentMode,
}: SharedAppPrototypePlayerProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);

  const initialPageId = useMemo(() => {
    if (pages.length === 0) {
      return null;
    }
    if (startFlowStartId) {
      const fs = flowStarts.find((item) => item.id === startFlowStartId);
      if (fs) {
        const startArt = artboards.find((a) => a.id === fs.artboardId);
        if (startArt?.pageId && pages.some((p) => p.id === startArt.pageId)) {
          return startArt.pageId;
        }
      }
    }
    if (startPageId && pages.some((p) => p.id === startPageId)) {
      return startPageId;
    }
    return resolveFallbackPageId(pages, null);
  }, [pages, flowStarts, artboards, startPageId, startFlowStartId]);

  const [activePageId, setActivePageId] = useState<string | null>(initialPageId);
  const effectivePageId = useMemo(
    () => (pages.length > 0 ? resolveFallbackPageId(pages, activePageId) : null),
    [pages, activePageId],
  );

  const pageArtboards = useMemo(
    () => (pages.length > 0 ? filterEntitiesByPage(artboards, pages, effectivePageId) : artboards),
    [artboards, pages, effectivePageId],
  );

  const clustered = useMemo(
    () =>
      clusterPrototypeFlows({
        pageArtboards,
        flows,
        flowStarts,
        legacyStartArtboardId,
      }),
    [pageArtboards, flows, flowStarts, legacyStartArtboardId],
  );

  const resolveConfiguredStartScreen = useCallback(() => {
    if (startFlowStartId) {
      const matched = clustered.namedFlows.find((f) => f.flowStartId === startFlowStartId);
      if (matched) {
        return { artboardId: matched.startArtboardId, flowId: matched.id };
      }
    }
    const artboardId = resolveInitialPrototypeScreen({
      clustered,
      selectedArtboardIds: [],
    });
    const flow =
      clustered.namedFlows.find((f) => f.startArtboardId === artboardId) ??
      clustered.namedFlows[0] ??
      null;
    return { artboardId, flowId: flow?.id ?? null };
  }, [clustered, startFlowStartId]);

  const [currentArtboardId, setCurrentArtboardId] = useState<string | null>(
    () => resolveConfiguredStartScreen().artboardId,
  );
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(
    () => resolveConfiguredStartScreen().flowId,
  );
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [widthMode, setWidthMode] = useState<LiveWidthMode>('responsive');

  const currentArtboard = useMemo(
    () =>
      artboards.find((a) => a.id === currentArtboardId) ?? pageArtboards[0] ?? artboards[0] ?? null,
    [artboards, pageArtboards, currentArtboardId],
  );

  const activeArtboardId = currentArtboard?.id ?? null;
  const activeArtboardPreset = currentArtboard?.viewportPreset ?? null;
  useEffect(() => {
    if (activeArtboardId && activeArtboardPreset) {
      setWidthMode(resolveDefaultLiveWidthMode(activeArtboardPreset));
      setContentHeight(null);
    }
  }, [activeArtboardId, activeArtboardPreset]);

  // Honor external navigation requests (e.g. clicking a comment in SharedCommentsDrawer while locked in App mode)
  const lastNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!navigateRequest || lastNonceRef.current === navigateRequest.nonce) {
      return;
    }
    lastNonceRef.current = navigateRequest.nonce;
    const target = artboards.find((a) => a.id === navigateRequest.artboardId);
    if (!target) {
      return;
    }
    if (target.pageId && pages.some((p) => p.id === target.pageId)) {
      setActivePageId(target.pageId);
    }
    setCurrentArtboardId(target.id);
    setHistoryStack([]);
  }, [navigateRequest, artboards, pages]);

  const artboardTitleById = useMemo(
    () => new Map(artboards.map((a) => [a.id, a.title])),
    [artboards],
  );

  const syncIframeMode = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !currentArtboard) {
      return;
    }
    const wired = flows
      .filter((f) => f.fromArtboardId === currentArtboard.id && f.triggerSelector !== null)
      .map((f) => ({
        id: f.id,
        triggerSelector: f.triggerSelector,
        targetTitle: artboardTitleById.get(f.toArtboardId) ?? 'Next',
      }));
    postToIframe(win, {
      type: 'oc:set-mode',
      mode: commentMode && allowComments ? 'comment' : 'prototype',
    });
    postToIframe(win, { type: 'oc:set-flows', flows: wired });
    postToIframe(win, { type: 'oc:set-show-hotspots', show: false });
  }, [artboardTitleById, commentMode, allowComments, currentArtboard, flows]);

  useEffect(() => {
    syncIframeMode();
  }, [syncIframeMode]);

  const handleRestart = useCallback(() => {
    const start = resolveConfiguredStartScreen();
    setCurrentArtboardId(start.artboardId);
    setSelectedFlowId(start.flowId);
    setHistoryStack([]);
  }, [resolveConfiguredStartScreen]);

  const handleBack = useCallback(() => {
    setHistoryStack((prev) => {
      if (prev.length === 0) {
        return prev;
      }
      const next = prev.slice(0, -1);
      const targetId = prev[prev.length - 1]!;
      const target = artboards.find((a) => a.id === targetId);
      if (target?.pageId && pages.some((p) => p.id === target.pageId)) {
        setActivePageId(target.pageId);
      }
      setCurrentArtboardId(targetId);
      return next;
    });
  }, [artboards, pages]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const iframe = iframeRef.current;
      if (!iframe || event.source !== iframe.contentWindow) {
        return;
      }
      const data = event.data as Partial<IframeBridgeEvent> | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
        return;
      }
      if (data.type === 'oc:ready') {
        syncIframeMode();
        return;
      }
      if (data.type === 'oc:content-height' && typeof data.scrollHeight === 'number') {
        if (Number.isFinite(data.scrollHeight) && data.scrollHeight > 0) {
          setContentHeight(Math.round(data.scrollHeight));
        }
        return;
      }
      if (data.type === 'oc:flow-navigate' && typeof data.flowId === 'string') {
        const flow = flows.find((f) => f.id === data.flowId);
        if (flow) {
          const target = artboards.find((a) => a.id === flow.toArtboardId);
          if (target && currentArtboard && target.id !== currentArtboard.id) {
            setHistoryStack((prev) => [...prev, currentArtboard.id]);
            if (target.pageId && pages.some((p) => p.id === target.pageId)) {
              setActivePageId(target.pageId);
            }
            setCurrentArtboardId(target.id);
          }
        }
        return;
      }
      if (data.type === 'oc:flow-dead-click') {
        const hasOutgoing =
          currentArtboard &&
          flows.some((f) => f.fromArtboardId === currentArtboard.id && f.triggerSelector !== null);
        if (hasOutgoing && iframe.contentWindow) {
          postToIframe(iframe.contentWindow, { type: 'oc:flash-hotspots', durationMs: 600 });
        }
        return;
      }
      if (data.type === 'oc:comment-escape') {
        onEscape?.();
        return;
      }
      if (data.type === 'oc:comment-toggle') {
        onToggleCommentMode?.();
        return;
      }
      if (data.type === 'oc:prototype-shortcut') {
        if (data.shortcut === 'escape') {
          onEscape?.();
        } else if (data.shortcut === 'back') {
          handleBack();
        } else if (data.shortcut === 'restart') {
          handleRestart();
        }
        return;
      }
      if (
        data.type === 'oc:element-picked' &&
        commentMode &&
        allowComments &&
        onPickElement &&
        typeof data.artboardId === 'string' &&
        typeof data.selector === 'string' &&
        typeof data.xPct === 'number' &&
        typeof data.yPct === 'number'
      ) {
        const rect = iframe.getBoundingClientRect();
        const screenX = rect.left + (data.xPct / 100) * rect.width;
        const screenY = rect.top + (data.yPct / 100) * rect.height;
        onPickElement(
          {
            artboardId: data.artboardId,
            artboardTitle: currentArtboard?.title ?? 'Screen',
            selector: data.selector,
            elementSnippet: typeof data.elementSnippet === 'string' ? data.elementSnippet : '',
            xPct: data.xPct,
            yPct: data.yPct,
            wPct: null,
            hPct: null,
          },
          { screenX, screenY },
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    allowComments,
    artboards,
    commentMode,
    currentArtboard,
    flows,
    handleBack,
    handleRestart,
    onEscape,
    onPickElement,
    onToggleCommentMode,
    pages,
    syncIframeMode,
  ]);

  const handleSelectPage = (nextPageId: string) => {
    setActivePageId(nextPageId);
    const nextPageArtboards = filterEntitiesByPage(artboards, pages, nextPageId);
    const nextClustered = clusterPrototypeFlows({
      pageArtboards: nextPageArtboards,
      flows,
      flowStarts,
      legacyStartArtboardId,
    });
    const nextStartId = resolveInitialPrototypeScreen({
      clustered: nextClustered,
      selectedArtboardIds: [],
    });
    setCurrentArtboardId(nextStartId);
    setSelectedFlowId(nextClustered.namedFlows[0]?.id ?? null);
    setHistoryStack([]);
  };

  const handleSelectFlow = (flowId: string) => {
    const flow = clustered.namedFlows.find((f) => f.id === flowId);
    if (!flow) {
      return;
    }
    setSelectedFlowId(flow.id);
    setCurrentArtboardId(flow.startArtboardId);
    setHistoryStack([]);
  };

  const srcdoc = useMemo(() => {
    if (!currentArtboard) {
      return '';
    }
    return renderArtboardDocument({
      artboard: currentArtboard,
      boardTokensCss,
      boardFonts,
      bridgeScript: buildIframeBridgeScript(currentArtboard.id, { initialMode: 'prototype' }),
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
      pauseAnimations: false,
      previewNavigationGuard: true,
      scrollbarMode: 'thin',
    });
  }, [currentArtboard, boardTokensCss, boardFonts, vendorBaseUrl, assetBaseUrl, cloudCsp]);

  if (!currentArtboard) {
    return (
      <div
        data-testid="shared-app-empty"
        className="w-screen h-screen flex items-center justify-center text-[13px]"
        style={{ background: 'var(--oc-bg)', color: 'var(--oc-text-muted)' }}
      >
        No screens available in this shared prototype.
      </div>
    );
  }

  return (
    <div
      data-testid="shared-app-prototype-player"
      data-content-height={contentHeight ?? undefined}
      className="relative w-screen h-screen overflow-hidden flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      <div
        className={`relative z-10 flex-1 w-full h-full overflow-y-hidden flex p-0 ${
          widthMode === 'fixed' ? 'overflow-x-auto' : 'overflow-x-hidden'
        }`}
      >
        <div
          className={
            widthMode === 'responsive'
              ? 'w-full h-full relative'
              : 'm-auto shrink-0 h-full relative'
          }
          style={{
            width: widthMode === 'responsive' ? '100%' : `${currentArtboard.width}px`,
            height: '100%',
          }}
        >
          <iframe
            ref={iframeRef}
            key={currentArtboard.id}
            data-testid="prototype-iframe"
            data-artboard-id={currentArtboard.id}
            title={currentArtboard.title}
            sandbox="allow-scripts"
            srcDoc={srcdoc}
            className="block border-0"
            style={{
              width: '100%',
              height: '100%',
              background: 'var(--oc-surface)',
              boxShadow: widthMode === 'fixed' ? 'var(--oc-artboard-shadow)' : undefined,
            }}
          />
        </div>
      </div>

      {/* Bottom-right ghost control dock matching SingleViewLiveChrome */}
      <div
        data-testid="shared-app-dock"
        className="oc-glass-pill fixed bottom-4 right-4 z-40 rounded-full px-1.5 py-1 flex items-center gap-1 max-w-[calc(100vw-24px)] overflow-x-auto select-none opacity-35 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150"
        style={{ color: 'var(--oc-text)' }}
      >
        {historyStack.length > 0 && (
          <button
            type="button"
            data-testid="shared-app-back-btn"
            aria-label="Previous screen"
            onClick={handleBack}
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)] shrink-0"
            style={{ color: 'var(--oc-text)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Back</span>
          </button>
        )}

        <button
          type="button"
          data-testid="shared-app-restart-btn"
          aria-label="Restart prototype"
          title="Restart prototype"
          onClick={handleRestart}
          className="h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)] shrink-0"
          style={{ color: 'var(--oc-text)' }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Restart</span>
        </button>

        <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

        <button
          type="button"
          data-testid="shared-app-width-toggle"
          onClick={() => setWidthMode((prev) => (prev === 'responsive' ? 'fixed' : 'responsive'))}
          className="h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11px] font-mono cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)] shrink-0 whitespace-nowrap"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {widthMode === 'responsive' ? (
            <>
              <Maximize2 className="w-3 h-3" />
              <span>Responsive</span>
            </>
          ) : (
            <>
              <Monitor className="w-3 h-3" />
              <span>Fixed {currentArtboard.width}px</span>
            </>
          )}
        </button>

        {pages.length > 1 && (
          <>
            <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />
            <OcSelect
              testId="shared-app-page-select"
              ariaLabel="Prototype page"
              variant="ghost"
              className="shrink-0 max-w-[140px]"
              value={effectivePageId ?? ''}
              options={pages.map((p) => ({ value: p.id, label: p.name }))}
              onChange={handleSelectPage}
            />
          </>
        )}

        {clustered.namedFlows.length > 1 && (
          <>
            <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />
            <OcSelect
              testId="shared-app-flow-select"
              ariaLabel="Prototype flow"
              variant="ghost"
              className="shrink-0 max-w-[140px]"
              value={selectedFlowId ?? clustered.namedFlows[0]?.id ?? ''}
              options={clustered.namedFlows.map((f) => ({ value: f.id, label: f.name }))}
              onChange={handleSelectFlow}
            />
          </>
        )}
      </div>
    </div>
  );
}
