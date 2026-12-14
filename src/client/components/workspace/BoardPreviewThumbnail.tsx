import { SquareDashed } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Board } from '../../../shared/types.js';
import { extractBoardPreviewPalette } from '../../lib/board-token-preview.js';
import { BoardCardCloudCanvas } from './BoardCardCloudCanvas.js';

export interface BoardPreviewThumbnailProps {
  board: Board;
  assetBaseUrl?: string | null;
  cloudCsp?: boolean;
  size?: 'card' | 'mini';
  hovered?: boolean;
  showCloudMist?: boolean;
  frameAccent?: string;
}

export function BoardPreviewThumbnail({
  board,
  size = 'card',
  hovered = false,
  showCloudMist = true,
  frameAccent,
}: BoardPreviewThumbnailProps) {
  const count = board.artboardCount ?? 0;
  const previewUrl = board.previewThumbnailUrl ?? null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgError = previewUrl !== null && failedUrl === previewUrl;
  const palette = useMemo(() => extractBoardPreviewPalette(board.tokensCss), [board.tokensCss]);
  const tintAccent = frameAccent ?? palette.accent;

  const isMini = size === 'mini';

  if (previewUrl && !imgError) {
    if (isMini) {
      return (
        <div
          data-testid={`board-preview-live-${board.id}`}
          className="w-16 h-11 rounded-lg border shrink-0 overflow-hidden relative flex items-center justify-center"
          style={{
            background: `color-mix(in srgb, ${tintAccent} 16%, var(--oc-surface-2))`,
            borderColor: 'var(--oc-border)',
          }}
        >
          <img
            data-testid={`board-preview-img-${board.id}`}
            src={previewUrl}
            alt={`${board.name} preview`}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailedUrl(previewUrl)}
            className="w-full h-full object-cover object-top block bg-white pointer-events-none select-none"
          />
        </div>
      );
    }

    return (
      <div
        data-testid={`board-preview-live-${board.id}`}
        className="w-full aspect-[16/10] overflow-hidden relative flex items-end justify-center px-3 pt-3"
        style={{
          background: `color-mix(in srgb, ${tintAccent} 18%, var(--oc-surface-2))`,
        }}
      >
        <div className="relative w-full h-full overflow-hidden pointer-events-none rounded-t-[10px] shadow-md">
          <img
            data-testid={`board-preview-img-${board.id}`}
            src={previewUrl}
            alt={`${board.name} preview`}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailedUrl(previewUrl)}
            className="w-full h-full object-cover object-top block bg-white select-none"
          />
        </div>
        {showCloudMist && <BoardCardCloudCanvas boardId={board.id} hovered={hovered} />}
      </div>
    );
  }

  if (isMini) {
    return (
      <div
        data-testid={`board-preview-fallback-${board.id}`}
        className="w-16 h-11 rounded-lg border shrink-0 overflow-hidden flex items-center justify-center"
        style={{
          background: count === 0 ? 'var(--oc-surface-2)' : palette.bg,
          borderColor: 'var(--oc-border)',
        }}
      >
        {count === 0 ? (
          <SquareDashed className="w-4 h-4 opacity-50" style={{ color: 'var(--oc-text-subtle)' }} />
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
      data-testid={`board-preview-fallback-${board.id}`}
      className="relative w-full aspect-[16/10] overflow-hidden flex items-end justify-center px-3.5 pt-3.5"
      style={{
        background:
          count === 0
            ? 'var(--oc-surface-2)'
            : `color-mix(in srgb, ${tintAccent} 16%, var(--oc-surface-2))`,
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
      {showCloudMist && count > 0 && <BoardCardCloudCanvas boardId={board.id} hovered={hovered} />}
    </div>
  );
}
