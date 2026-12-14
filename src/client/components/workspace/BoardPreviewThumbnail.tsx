import { SquareDashed } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../../shared/html-runtime.js';
import type { Board, BoardPreviewPayload } from '../../../shared/types.js';
import * as api from '../../lib/api.js';
import { extractBoardPreviewPalette } from '../../lib/board-token-preview.js';
import { BoardCardCloudCanvas } from './BoardCardCloudCanvas.js';

const MAX_CONCURRENT_PREVIEWS = 6;
const previewCache = new Map<string, BoardPreviewPayload | null>();
const inflightRequests = new Map<string, Promise<BoardPreviewPayload | null>>();
const pendingQueue: Array<() => void> = [];
let activeFetches = 0;

function cacheKey(boardId: string, updatedAt: string): string {
  return `${boardId}:${updatedAt}`;
}

export function invalidateBoardPreviewCache(boardId: string): void {
  const prefix = `${boardId}:`;
  for (const key of Array.from(previewCache.keys())) {
    if (key.startsWith(prefix)) {
      previewCache.delete(key);
    }
  }
}

function enqueuePreviewFetch(
  boardId: string,
  updatedAt: string,
): Promise<BoardPreviewPayload | null> {
  const key = cacheKey(boardId, updatedAt);
  if (previewCache.has(key)) {
    return Promise.resolve(previewCache.get(key) ?? null);
  }
  const existing = inflightRequests.get(key);
  if (existing) {
    return existing;
  }

  const promise = new Promise<BoardPreviewPayload | null>((resolve) => {
    const start = () => {
      activeFetches += 1;
      void api
        .getBoardPreview(boardId)
        .then((payload) => {
          previewCache.set(key, payload);
          resolve(payload);
        })
        .catch(() => {
          resolve(null);
        })
        .finally(() => {
          activeFetches = Math.max(0, activeFetches - 1);
          inflightRequests.delete(key);
          const next = pendingQueue.shift();
          if (next) {
            next();
          }
        });
    };

    if (activeFetches < MAX_CONCURRENT_PREVIEWS) {
      start();
    } else {
      pendingQueue.push(start);
    }
  });

  inflightRequests.set(key, promise);
  return promise;
}

export interface BoardPreviewThumbnailProps {
  board: Board;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  size?: 'card' | 'mini';
  hovered?: boolean;
  showCloudMist?: boolean;
}

export function BoardPreviewThumbnail({
  board,
  assetBaseUrl,
  cloudCsp,
  size = 'card',
  hovered = false,
  showCloudMist = true,
}: BoardPreviewThumbnailProps) {
  const count = board.artboardCount ?? 0;
  const key = cacheKey(board.id, board.updatedAt);
  const [preview, setPreview] = useState<BoardPreviewPayload | null>(() =>
    count > 0 ? (previewCache.get(key) ?? null) : null,
  );
  const [inView, setInView] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const palette = useMemo(() => extractBoardPreviewPalette(board.tokensCss), [board.tokensCss]);

  useEffect(() => {
    if (count === 0) {
      setPreview(null);
      return;
    }
    const cached = previewCache.get(key);
    if (cached !== undefined) {
      setPreview(cached);
    }
  }, [count, key]);

  useEffect(() => {
    if (count === 0) {
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [count]);

  useEffect(() => {
    if (count === 0 || !inView) {
      return;
    }
    let cancelled = false;
    void enqueuePreviewFetch(board.id, board.updatedAt).then((res) => {
      if (!cancelled) {
        setPreview(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [board.id, board.updatedAt, count, inView]);

  const srcDoc = useMemo(() => {
    if (!preview) {
      return '';
    }
    return renderArtboardDocument({
      artboard: preview.artboard,
      boardTokensCss: preview.boardTokensCss,
      boardFonts: preview.boardFonts,
      vendorBaseUrl: window.location.origin,
      assetBaseUrl,
      cloudCsp,
      pauseAnimations: true,
    });
  }, [assetBaseUrl, cloudCsp, preview]);

  const isMini = size === 'mini';

  if (count === 0 || !preview) {
    if (isMini) {
      return (
        <div
          ref={containerRef}
          data-testid={`board-preview-fallback-${board.id}`}
          className="w-16 h-11 rounded-lg border shrink-0 overflow-hidden flex items-center justify-center"
          style={{
            background: count === 0 ? 'var(--oc-surface-2)' : palette.bg,
            borderColor: 'var(--oc-border)',
          }}
        >
          {count === 0 ? (
            <SquareDashed
              className="w-4 h-4 opacity-50"
              style={{ color: 'var(--oc-text-subtle)' }}
            />
          ) : (
            <span
              className="w-9 h-6 rounded-[4px] border"
              style={{ background: palette.surface, borderColor: palette.border }}
            />
          )}
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        data-testid={`board-preview-fallback-${board.id}`}
        className="relative w-full aspect-[16/10] overflow-hidden flex items-end justify-center px-3.5 pt-3.5"
        style={{
          background:
            count === 0
              ? 'var(--oc-surface-2)'
              : `color-mix(in srgb, ${palette.accent} 14%, var(--oc-surface-2))`,
        }}
      >
        {count === 0 ? (
          <div className="m-auto flex flex-col items-center justify-center gap-1.5 opacity-60">
            <SquareDashed className="w-6 h-6" style={{ color: 'var(--oc-text-subtle)' }} />
            <span className="text-[11px] font-medium" style={{ color: 'var(--oc-text-subtle)' }}>
              Empty board
            </span>
          </div>
        ) : (
          <div
            className="w-full h-full rounded-t-[10px] border border-b-0 p-3 flex flex-col justify-between shadow-sm"
            style={{ background: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="h-2 w-16 rounded-full opacity-80"
                style={{ background: palette.accent }}
              />
              <span
                className="h-2 w-6 rounded-full opacity-35"
                style={{ background: palette.text }}
              />
            </div>
            <div className="space-y-1.5 mb-2">
              <span
                className="block h-2 w-3/4 rounded-full opacity-50"
                style={{ background: palette.text }}
              />
              <span
                className="block h-2 w-1/2 rounded-full opacity-25"
                style={{ background: palette.text }}
              />
            </div>
          </div>
        )}
        {showCloudMist && count > 0 && (
          <BoardCardCloudCanvas boardId={board.id} hovered={hovered} />
        )}
      </div>
    );
  }

  const artW = Math.max(320, preview.artboard.width);
  const artH = Math.max(200, preview.artboard.height);
  const targetW = isMini ? 60 : 320;
  const targetH = isMini ? 40 : 196;
  const previewScale = Math.min(targetW / artW, targetH / artH);

  if (isMini) {
    return (
      <div
        ref={containerRef}
        data-testid={`board-preview-live-${board.id}`}
        className="w-16 h-11 rounded-lg border shrink-0 overflow-hidden relative flex items-center justify-center"
        style={{
          background: `color-mix(in srgb, ${palette.accent} 16%, var(--oc-surface-2))`,
          borderColor: 'var(--oc-border)',
        }}
      >
        <div
          className="relative overflow-hidden pointer-events-none rounded-[4px] shadow-xs"
          style={{
            width: `${Math.round(artW * previewScale)}px`,
            height: `${Math.round(artH * previewScale)}px`,
          }}
        >
          <iframe
            title={`Preview ${board.name}`}
            sandbox="allow-scripts"
            tabIndex={-1}
            srcDoc={srcDoc}
            className="block border-0 bg-white pointer-events-none"
            style={{
              width: `${artW}px`,
              height: `${artH}px`,
              transform: `scale(${previewScale})`,
              transformOrigin: 'top left',
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid={`board-preview-live-${board.id}`}
      className="w-full aspect-[16/10] overflow-hidden relative flex items-end justify-center px-3 pt-3"
      style={{
        background: `color-mix(in srgb, ${palette.accent} 16%, var(--oc-surface-2))`,
      }}
    >
      <div
        className="relative overflow-hidden pointer-events-none rounded-t-[10px] shadow-md"
        style={{
          width: `${Math.round(artW * previewScale)}px`,
          height: `${Math.round(artH * previewScale)}px`,
        }}
      >
        <iframe
          title={`Preview ${board.name}`}
          sandbox="allow-scripts"
          tabIndex={-1}
          srcDoc={srcDoc}
          className="block border-0 bg-white pointer-events-none"
          style={{
            width: `${artW}px`,
            height: `${artH}px`,
            transform: `scale(${previewScale})`,
            transformOrigin: 'top left',
          }}
        />
      </div>
      {showCloudMist && <BoardCardCloudCanvas boardId={board.id} hovered={hovered} />}
    </div>
  );
}
