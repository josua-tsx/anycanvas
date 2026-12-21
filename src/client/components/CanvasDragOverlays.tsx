import type { Artboard } from '../../shared/types.js';
import type { DragState } from '../hooks/useCanvasDrag.js';
import type { SnapGuide } from '../lib/snap-guides.js';

export interface CanvasDragOverlaysProps {
  selectedCount: number;
  selectionGroupBox: { x: number; y: number; width: number; height: number } | null;
  snapGuides: SnapGuide[];
  dragState: DragState | null;
  artboards: Artboard[];
  invZoom: number;
}

export function CanvasDragOverlays({
  selectedCount,
  selectionGroupBox,
  snapGuides,
  dragState,
  artboards,
  invZoom,
}: CanvasDragOverlaysProps) {
  return (
    <>
      {selectedCount > 1 && selectionGroupBox && (
        <div
          data-testid="multi-selection-box"
          className="pointer-events-none absolute rounded-xl"
          style={{
            left: `${selectionGroupBox.x - 10}px`,
            top: `${selectionGroupBox.y - 10}px`,
            width: `${selectionGroupBox.width + 20}px`,
            height: `${selectionGroupBox.height + 20}px`,
            border: `${Math.max(1.5, 1.5 * invZoom)}px dashed var(--oc-accent)`,
          }}
        />
      )}

      {snapGuides.map((g) =>
        g.axis === 'x' ? (
          <div
            key={`gx-${g.pos}-${g.start}-${g.end}`}
            className="pointer-events-none absolute"
            style={{
              left: `${g.pos}px`,
              top: `${g.start}px`,
              width: `${Math.max(1, invZoom)}px`,
              height: `${Math.max(1, g.end - g.start)}px`,
              background: 'var(--oc-brand)',
            }}
          />
        ) : (
          <div
            key={`gy-${g.pos}-${g.start}-${g.end}`}
            className="pointer-events-none absolute"
            style={{
              left: `${g.start}px`,
              top: `${g.pos}px`,
              width: `${Math.max(1, g.end - g.start)}px`,
              height: `${Math.max(1, invZoom)}px`,
              background: 'var(--oc-brand)',
            }}
          />
        ),
      )}

      {dragState?.type === 'marquee' && dragState.moved && (
        <div
          data-testid="marquee-selection-box"
          className="pointer-events-none absolute border border-[var(--oc-accent)] bg-[var(--oc-accent)]/15 rounded-sm"
          style={{
            left: `${Math.min(dragState.startWorldX, dragState.currentWorldX)}px`,
            top: `${Math.min(dragState.startWorldY, dragState.currentWorldY)}px`,
            width: `${Math.abs(dragState.currentWorldX - dragState.startWorldX)}px`,
            height: `${Math.abs(dragState.currentWorldY - dragState.startWorldY)}px`,
            borderWidth: `${Math.max(1, invZoom)}px`,
          }}
        />
      )}

      {dragState?.type === 'draw-artboard' && (
        <div
          data-testid="draw-artboard-preview"
          className="pointer-events-none absolute rounded-xl"
          style={{
            left: `${Math.min(dragState.startWorldX, dragState.currentWorldX)}px`,
            top: `${Math.min(dragState.startWorldY, dragState.currentWorldY)}px`,
            width: `${Math.max(2, Math.abs(dragState.currentWorldX - dragState.startWorldX))}px`,
            height: `${Math.max(2, Math.abs(dragState.currentWorldY - dragState.startWorldY))}px`,
            border: `${Math.max(1.5, 2 * invZoom)}px dashed var(--oc-accent)`,
            background: 'var(--oc-accent-soft)',
          }}
        >
          <span
            className="inline-block px-1.5 py-0.5 rounded text-[11px] font-mono"
            style={{
              background: 'var(--oc-surface)',
              color: 'var(--oc-text)',
              border: '1px solid var(--oc-border-strong)',
              transform: `scale(${invZoom})`,
              transformOrigin: 'top left',
            }}
          >
            {Math.round(Math.abs(dragState.currentWorldX - dragState.startWorldX))} ×{' '}
            {Math.round(Math.abs(dragState.currentWorldY - dragState.startWorldY))}
          </span>
        </div>
      )}

      {dragState?.type === 'draw-section' &&
        (() => {
          const rawW = Math.round(Math.abs(dragState.currentWorldX - dragState.startWorldX));
          const rawH = Math.round(Math.abs(dragState.currentWorldY - dragState.startWorldY));
          const willCancel = rawW < 40 || rawH < 40;
          return (
            <div
              data-testid="draw-section-preview"
              data-section-color="sky"
              className="pointer-events-none absolute rounded-[26px]"
              style={{
                left: `${Math.min(dragState.startWorldX, dragState.currentWorldX)}px`,
                top: `${Math.min(dragState.startWorldY, dragState.currentWorldY)}px`,
                width: `${Math.max(2, rawW)}px`,
                height: `${Math.max(2, rawH)}px`,
                border: `${Math.max(1.5, 2 * invZoom)}px dashed ${
                  willCancel ? 'var(--oc-text-subtle)' : 'var(--oc-section-border)'
                }`,
                background: willCancel ? 'transparent' : 'var(--oc-section-tint)',
              }}
            >
              <span
                className="inline-block px-1.5 py-0.5 rounded text-[11px] font-mono whitespace-nowrap"
                style={{
                  background: 'var(--oc-surface)',
                  color: willCancel ? 'var(--oc-text-subtle)' : 'var(--oc-text)',
                  border: '1px solid var(--oc-border-strong)',
                  transform: `scale(${invZoom})`,
                  transformOrigin: 'top left',
                }}
              >
                {rawW} × {rawH}
              </span>
            </div>
          );
        })()}

      {dragState?.type === 'resize' && (
        <div
          data-testid="resize-dimension-badge"
          className="pointer-events-none absolute z-40 rounded-lg px-2 py-0.5 text-[11px] font-mono font-medium whitespace-nowrap"
          style={{
            left: `${
              (artboards.find((a) => a.id === dragState.artboardId)?.x ?? 0) + dragState.width + 8
            }px`,
            top: `${
              (artboards.find((a) => a.id === dragState.artboardId)?.y ?? 0) + dragState.height + 8
            }px`,
            background: 'var(--oc-surface)',
            color: 'var(--oc-text)',
            border: '1px solid var(--oc-accent)',
            boxShadow: 'var(--oc-shadow)',
            transform: `scale(${invZoom})`,
            transformOrigin: 'top left',
          }}
        >
          {dragState.width} × {dragState.height}
        </div>
      )}
    </>
  );
}
