import { Columns2, FileText, Minus, Plus, RotateCcw } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import type { Artboard, ArtboardVersion, Board, ViewportPreset } from '../shared/types.js';
import { ArtboardFrame } from './components/ArtboardFrame.js';
import { CompareModal } from './components/CompareModal.js';
import { DesignSystemPanel } from './components/DesignSystemPanel.js';
import { Sidebar } from './components/Sidebar.js';
import { VersionHistoryDrawer } from './components/VersionHistoryDrawer.js';
import * as api from './lib/api.js';
import type { IframeBridgeEvent } from './lib/iframe-bridge.js';
import { connectCanvasWs } from './lib/ws.js';

const VIRTUALIZATION_THRESHOLD = 12;
const VIRTUALIZATION_OVERSCAN_PX = 200;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.0;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

export function App() {
  const [boards, setBoards] = useState<Board[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [artboards, setArtboards] = useState<Artboard[]>([]);
  const [camera, setCamera] = useState({ panX: 32, panY: 32, zoom: 0.75 });
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 800 });

  const [showDesignSystem, setShowDesignSystem] = useState(false);
  const [historyArtboardId, setHistoryArtboardId] = useState<string | null>(null);
  const [historyVersions, setHistoryVersions] = useState<ArtboardVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<Record<string, string>>({});

  const [dragState, setDragState] = useState<{
    type: 'pan' | 'artboard';
    artboardId?: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  const canvasViewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const activeBoardIdRef = useRef<string | null>(null);
  const historyArtboardIdRef = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const zoomRef = useRef(camera.zoom);

  activeBoardIdRef.current = activeBoardId;
  historyArtboardIdRef.current = historyArtboardId;
  zoomRef.current = camera.zoom;

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? null,
    [boards, activeBoardId],
  );

  const loadBoards = useCallback(async (preferredBoardId?: string | null) => {
    const nextBoards = await api.listBoards();
    setBoards(nextBoards);
    setActiveBoardId((prev) => {
      const target = preferredBoardId !== undefined ? preferredBoardId : prev;
      if (target && nextBoards.some((b) => b.id === target)) {
        return target;
      }
      return nextBoards[0]?.id ?? null;
    });
  }, []);

  const loadArtboards = useCallback(async (boardId: string | null) => {
    if (!boardId) {
      setArtboards([]);
      return;
    }
    try {
      const next = await api.listArtboards(boardId);
      setArtboards(next);
      setCompareIds((prev) => prev.filter((id) => next.some((a) => a.id === id)));
    } catch {
      setArtboards([]);
    }
  }, []);

  const loadVersions = useCallback(async (artboardId: string) => {
    setHistoryLoading(true);
    try {
      const versions = await api.listArtboardVersions(artboardId);
      setHistoryVersions(versions);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  useEffect(() => {
    void loadArtboards(activeBoardId);
    setHistoryArtboardId(null);
    setShowCompareModal(false);
    setCompareIds([]);
    setRuntimeErrors({});
  }, [activeBoardId, loadArtboards]);

  // Clear runtime errors when an artboard advances to a new version (e.g. after revert or fix).
  const versionKey = useMemo(
    () => artboards.map((a) => `${a.id}:${a.currentVersionId}`).join('|'),
    [artboards],
  );
  const prevVersionMapRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const prev = prevVersionMapRef.current;
    const nextMap = new Map<string, string>();
    const clearedIds: string[] = [];
    for (const a of artboards) {
      nextMap.set(a.id, a.currentVersionId);
      const oldVer = prev.get(a.id);
      if (oldVer && oldVer !== a.currentVersionId) {
        clearedIds.push(a.id);
      }
    }
    prevVersionMapRef.current = nextMap;
    if (clearedIds.length > 0) {
      setRuntimeErrors((curr) => {
        const copy = { ...curr };
        for (const id of clearedIds) {
          delete copy[id];
        }
        return copy;
      });
    }
  }, [versionKey, artboards]);

  // Live WebSocket synchronization (FR-5).
  useEffect(() => {
    return connectCanvasWs({
      onMessage: ({ event }) => {
        if (event.type === 'board:changed' || event.type === 'board:deleted') {
          void loadBoards();
        }
        if (
          (event.type === 'artboard:changed' || event.type === 'artboard:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadArtboards(event.boardId);
          if (
            event.type === 'artboard:changed' &&
            historyArtboardIdRef.current === event.entityId
          ) {
            void loadVersions(event.entityId);
          }
          if (
            event.type === 'artboard:deleted' &&
            historyArtboardIdRef.current === event.entityId
          ) {
            setHistoryArtboardId(null);
          }
        }
      },
      onReconnect: () => {
        void loadBoards();
        if (activeBoardIdRef.current) {
          void loadArtboards(activeBoardIdRef.current);
        }
      },
    });
  }, [loadBoards, loadArtboards, loadVersions]);

  // Verified postMessage handler for sandboxed iframes (NFR-Sec-Iframe, NFR-Error-Recovery).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Partial<IframeBridgeEvent> | null;
      if (!msg || typeof msg !== 'object' || typeof msg.artboardId !== 'string') {
        return;
      }
      const expectedIframe = iframeRefs.current.get(msg.artboardId);
      if (!expectedIframe || event.source !== expectedIframe.contentWindow) {
        return;
      }
      if (msg.type === 'oc:runtime-error' && typeof msg.message === 'string') {
        setRuntimeErrors((prev) => ({
          ...prev,
          [msg.artboardId!]: msg.message!,
        }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Measure canvas container for off-screen virtualization (NFR-Perf-Virt).
  useEffect(() => {
    const el = canvasViewportRef.current;
    if (!el) {
      return;
    }
    const updateSize = () => {
      setViewportSize({
        width: el.clientWidth || 1280,
        height: el.clientHeight || 800,
      });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeBoardId]);

  const registerIframe = useCallback((artboardId: string, el: HTMLIFrameElement | null) => {
    if (el) {
      iframeRefs.current.set(artboardId, el);
    } else {
      iframeRefs.current.delete(artboardId);
    }
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const beginDrag = (
    initial: NonNullable<typeof dragState>,
    captureEl?: HTMLElement | null,
    pointerId?: number,
  ) => {
    dragCleanupRef.current?.();
    let latest = initial;
    document.body.classList.add('oc-dragging');
    if (captureEl && pointerId !== undefined) {
      try {
        captureEl.setPointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture is unavailable for synthetic events.
      }
    }
    setDragState(latest);

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - latest.startClientX;
      const dy = e.clientY - latest.startClientY;

      if (latest.type === 'pan') {
        const nextPanX = latest.originX + dx;
        const nextPanY = latest.originY + dy;
        setCamera((c) => ({ ...c, panX: nextPanX, panY: nextPanY }));
        latest = { ...latest, currentX: nextPanX, currentY: nextPanY };
        setDragState(latest);
      } else if (latest.type === 'artboard') {
        const nextX = Math.round(latest.originX + dx / zoomRef.current);
        const nextY = Math.round(latest.originY + dy / zoomRef.current);
        latest = { ...latest, currentX: nextX, currentY: nextY };
        setDragState(latest);
      }
    };

    const onPointerUp = () => {
      cleanup();
      setDragState(null);
      if (
        latest.type === 'artboard' &&
        latest.artboardId &&
        (latest.currentX !== latest.originX || latest.currentY !== latest.originY)
      ) {
        const { artboardId, currentX, currentY } = latest;
        setArtboards((prev) =>
          prev.map((a) => (a.id === artboardId ? { ...a, x: currentX, y: currentY } : a)),
        );
        void api.updateArtboardLayout(artboardId, { x: currentX, y: currentY });
      }
    };

    const cleanup = () => {
      document.body.classList.remove('oc-dragging');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('[data-artboard-id]')) {
      return;
    }
    beginDrag(
      {
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        originX: camera.panX,
        originY: camera.panY,
        currentX: camera.panX,
        currentY: camera.panY,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleStartArtboardDrag = (
    artboard: Artboard,
    e: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (e.button !== 0) {
      return;
    }
    e.stopPropagation();
    beginDrag(
      {
        type: 'artboard',
        artboardId: artboard.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        originX: artboard.x,
        originY: artboard.y,
        currentX: artboard.x,
        currentY: artboard.y,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setCamera((c) => ({ ...c, zoom: clampZoom(c.zoom * factor) }));
    } else {
      setCamera((c) => ({
        ...c,
        panX: c.panX - e.deltaX,
        panY: c.panY - e.deltaY,
      }));
    }
  };

  const handleCreateBoard = async (name: string) => {
    const created = await api.createBoard({ name });
    await loadBoards(created.id);
  };

  const handleRenameBoard = async (boardId: string, name: string) => {
    await api.updateBoard(boardId, { name });
    await loadBoards(boardId);
  };

  const handleDeleteBoard = async (boardId: string) => {
    await api.deleteBoard(boardId);
    await loadBoards(activeBoardId === boardId ? null : activeBoardId);
  };

  const handleCreateArtboard = async () => {
    if (!activeBoard) {
      return;
    }
    const num = artboards.length + 1;
    await api.createArtboard(activeBoard.id, {
      title: `Screen ${num}`,
      html: `<div class="min-h-screen bg-slate-50 p-8 text-slate-900"><div class="max-w-xl mx-auto rounded-xl bg-white p-6 shadow"><h1 class="text-2xl font-bold mb-2">Screen ${num}</h1><p class="text-slate-600">Edit via MCP or inline tools.</p></div></div>`,
    });
    await loadArtboards(activeBoard.id);
  };

  const handleChangeViewport = async (artboardId: string, preset: ViewportPreset) => {
    const updated = await api.updateArtboardLayout(artboardId, { viewportPreset: preset });
    setArtboards((prev) => prev.map((a) => (a.id === artboardId ? updated : a)));
  };

  const handleToggleCompare = (artboardId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(artboardId)) {
        return prev.filter((id) => id !== artboardId);
      }
      if (prev.length >= 2) {
        return [prev[1]!, artboardId];
      }
      return [...prev, artboardId];
    });
  };

  const handleOpenHistory = (artboard: Artboard) => {
    setHistoryArtboardId(artboard.id);
    setShowDesignSystem(false);
    void loadVersions(artboard.id);
  };

  const handleRevertVersion = async (artboardId: string, versionId: string) => {
    const reverted = await api.revertArtboardVersion(artboardId, versionId);
    setArtboards((prev) => prev.map((a) => (a.id === artboardId ? reverted : a)));
    setRuntimeErrors((prev) => {
      const next = { ...prev };
      delete next[artboardId];
      return next;
    });
    if (historyArtboardId === artboardId) {
      await loadVersions(artboardId);
    }
  };

  const handleRevertPrevious = async (artboard: Artboard) => {
    const versions = await api.listArtboardVersions(artboard.id);
    const previous = [...versions]
      .reverse()
      .find((v) => v.id !== artboard.currentVersionId);
    if (!previous) {
      return;
    }
    await handleRevertVersion(artboard.id, previous.id);
  };

  const handleDeleteArtboard = async (artboardId: string) => {
    await api.deleteArtboard(artboardId);
    if (activeBoardId) {
      await loadArtboards(activeBoardId);
    }
  };

  const displayedArtboards = useMemo(() => {
    if (dragState?.type === 'artboard' && dragState.artboardId) {
      return artboards.map((a) =>
        a.id === dragState.artboardId
          ? { ...a, x: dragState.currentX, y: dragState.currentY }
          : a,
      );
    }
    return artboards;
  }, [artboards, dragState]);

  const shouldVirtualize = displayedArtboards.length > VIRTUALIZATION_THRESHOLD;
  const visibleBounds = useMemo(() => {
    const overscan = VIRTUALIZATION_OVERSCAN_PX / camera.zoom;
    const minX = -camera.panX / camera.zoom - overscan;
    const minY = -camera.panY / camera.zoom - overscan;
    const maxX = (viewportSize.width - camera.panX) / camera.zoom + overscan;
    const maxY = (viewportSize.height - camera.panY) / camera.zoom + overscan;
    return { minX, minY, maxX, maxY };
  }, [camera, viewportSize]);

  const historyArtboard = useMemo(
    () => artboards.find((a) => a.id === historyArtboardId) ?? null,
    [artboards, historyArtboardId],
  );

  const comparePair = useMemo(() => {
    if (compareIds.length !== 2) {
      return null;
    }
    const left = artboards.find((a) => a.id === compareIds[0]);
    const right = artboards.find((a) => a.id === compareIds[1]);
    return left && right ? { left, right } : null;
  }, [compareIds, artboards]);

  const vendorBaseUrl = window.location.origin;

  return (
    <div className="h-screen w-screen flex bg-slate-950 text-slate-100 overflow-hidden">
      <Sidebar
        boards={boards}
        activeBoardId={activeBoardId}
        onSelectBoard={setActiveBoardId}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleDeleteBoard}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header className="h-12 shrink-0 border-b border-slate-800 bg-slate-900/90 px-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h2 data-testid="active-board-title" className="text-sm font-semibold truncate">
              {activeBoard ? activeBoard.name : 'No board selected'}
            </h2>
            {activeBoard && (
              <span className="text-xs text-slate-400">
                {artboards.length} {artboards.length === 1 ? 'artboard' : 'artboards'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-md border border-slate-700 bg-slate-950/70">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setCamera((c) => ({ ...c, zoom: clampZoom(c.zoom - 0.1) }))}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span data-testid="zoom-percent" className="px-2 text-xs font-mono text-slate-200">
                {Math.round(camera.zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setCamera((c) => ({ ...c, zoom: clampZoom(c.zoom + 0.1) }))}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Reset zoom"
                onClick={() => setCamera({ panX: 32, panY: 32, zoom: 1 })}
                className="p-1.5 text-slate-400 hover:text-white border-l border-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            {activeBoard && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCreateArtboard()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Artboard
                </button>

                <button
                  type="button"
                  disabled={!comparePair}
                  onClick={() => setShowCompareModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-slate-100 cursor-pointer"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  Compare ({compareIds.length}/2)
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowDesignSystem((v) => !v);
                    setHistoryArtboardId(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    showDesignSystem
                      ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                      : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Design System
                </button>
              </>
            )}
          </div>
        </header>

        <div className="flex-1 flex min-h-0 relative">
          <main
            ref={canvasViewportRef}
            data-testid="canvas-viewport"
            onPointerDown={handleCanvasPointerDown}
            onWheel={handleWheel}
            className="flex-1 relative overflow-hidden canvas-grid-bg select-none"
          >
            {!activeBoard ? (
              <div className="h-full w-full flex items-center justify-center text-sm text-slate-400">
                Create or select a board in the sidebar to begin.
              </div>
            ) : (
              <div
                data-testid="canvas-surface"
                style={{
                  transform: `translate3d(${camera.panX}px, ${camera.panY}px, 0) scale(${camera.zoom})`,
                  transformOrigin: '0 0',
                }}
                className="absolute top-0 left-0 w-px h-px"
              >
                {displayedArtboards.map((artboard) => {
                  const isVisible =
                    artboard.x + artboard.width >= visibleBounds.minX &&
                    artboard.x <= visibleBounds.maxX &&
                    artboard.y + artboard.height >= visibleBounds.minY &&
                    artboard.y <= visibleBounds.maxY;

                  return (
                    <ArtboardFrame
                      key={artboard.id}
                      artboard={artboard}
                      boardTokensCss={activeBoard.tokensCss}
                      vendorBaseUrl={vendorBaseUrl}
                      isVirtualized={shouldVirtualize && !isVisible}
                      isInteracting={dragState !== null}
                      isSelectedForCompare={compareIds.includes(artboard.id)}
                      runtimeError={runtimeErrors[artboard.id]}
                      registerIframe={registerIframe}
                      onStartDrag={handleStartArtboardDrag}
                      onChangeViewport={handleChangeViewport}
                      onToggleCompare={handleToggleCompare}
                      onOpenHistory={handleOpenHistory}
                      onRevertPrevious={handleRevertPrevious}
                      onDelete={handleDeleteArtboard}
                    />
                  );
                })}
              </div>
            )}
          </main>

          {showDesignSystem && activeBoard && (
            <DesignSystemPanel
              board={activeBoard}
              onSaveDesignSystem={async (input) => {
                const updated = await api.updateBoard(activeBoard.id, input);
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onRefreshFromDisk={async (path) => {
                const updated = await api.refreshBoardDesignMd(activeBoard.id, path);
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onUnlinkPath={async () => {
                const updated = await api.updateBoard(activeBoard.id, {
                  linkedDesignMdPath: null,
                });
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onClose={() => setShowDesignSystem(false)}
            />
          )}

          {historyArtboard && (
            <VersionHistoryDrawer
              artboard={historyArtboard}
              versions={historyVersions}
              loading={historyLoading}
              onRevert={handleRevertVersion}
              onClose={() => setHistoryArtboardId(null)}
            />
          )}
        </div>
      </div>

      {showCompareModal && comparePair && activeBoard && (
        <CompareModal
          left={comparePair.left}
          right={comparePair.right}
          boardTokensCss={activeBoard.tokensCss}
          vendorBaseUrl={vendorBaseUrl}
          onClose={() => setShowCompareModal(false)}
        />
      )}
    </div>
  );
}
