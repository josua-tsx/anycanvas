import {
  Eye,
  EyeOff,
  GitBranch,
  Hand,
  Maximize2,
  MessageSquare,
  Minus,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  Type,
} from 'lucide-react';
import type { RefObject } from 'react';
import type { ToolMode } from '../lib/iframe-bridge.js';

const DOCK_TOOL_ITEMS = [
  { id: 'select', label: 'Select', title: 'Select (V)', icon: MousePointer2 },
  { id: 'hand', label: 'Hand', title: 'Hand Pan (H)', icon: Hand },
  { id: 'comment', label: 'Comment', title: 'Comment (C)', icon: MessageSquare },
  { id: 'edit', label: 'Edit Text', title: 'Edit Text / Place Label (T)', icon: Type },
  { id: 'interact', label: 'Interact', title: 'Live Interact (I)', icon: MousePointerClick },
  { id: 'flow', label: 'Flow', title: 'Flow Connector (F)', icon: GitBranch },
] as const;

export interface CanvasDockProps {
  dockShifted: boolean;
  toolMode: ToolMode;
  artboardCount: number;
  globalPlayAnimations: boolean;
  showFlowArrows: boolean;
  zoomPercentRef: RefObject<HTMLSpanElement | null>;
  zoomPercent: number;
  onSelectToolMode: (mode: ToolMode) => void;
  onToggleGlobalAnimations: () => void;
  onToggleFlowArrows: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitArtboards: () => void;
  onResetZoom: () => void;
}

export function CanvasDock({
  dockShifted,
  toolMode,
  artboardCount,
  globalPlayAnimations,
  showFlowArrows,
  zoomPercentRef,
  zoomPercent,
  onSelectToolMode,
  onToggleGlobalAnimations,
  onToggleFlowArrows,
  onZoomOut,
  onZoomIn,
  onFitArtboards,
  onResetZoom,
}: CanvasDockProps) {
  return (
    <div
      data-testid="canvas-bottom-dock"
      className={`absolute bottom-5 z-30 flex items-center gap-2 ${
        dockShifted ? 'left-[264px]' : 'left-1/2 -translate-x-1/2'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Compact 5-tool icon-only dock */}
      <div className="oc-dock flex items-center h-10 p-1 gap-0.5">
        <div role="group" aria-label="Canvas tool mode" className="flex items-center gap-0.5">
          {DOCK_TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                title={item.title}
                aria-label={item.label}
                onClick={() => onSelectToolMode(item.id)}
                className="oc-dock-btn"
                data-active={toolMode === item.id ? 'true' : 'false'}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Paired compact Zoom + Animation pill */}
      <div className="oc-dock flex items-center h-10 px-1.5 gap-0.5">
        <button
          type="button"
          onClick={onZoomOut}
          className="oc-dock-btn"
          aria-label="Zoom out"
          title="Zoom out (⌘-)"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onResetZoom}
          aria-label="Reset zoom"
          className="px-1.5 h-7 rounded text-[11px] font-mono tabular-nums cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-text)' }}
          title="Reset to 100% (⌘0)"
        >
          <span ref={zoomPercentRef} data-testid="zoom-percent">
            {zoomPercent}%
          </span>
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          className="oc-dock-btn"
          aria-label="Zoom in"
          title="Zoom in (⌘+)"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={artboardCount === 0}
          onClick={onFitArtboards}
          className="oc-dock-btn disabled:opacity-40"
          aria-label="Fit to screen"
          title="Fit all artboards (⌘1)"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 mx-0.5" style={{ background: 'var(--oc-border)' }} />
        <button
          type="button"
          onClick={onToggleGlobalAnimations}
          className="oc-dock-btn"
          data-lit={globalPlayAnimations ? 'true' : 'false'}
          aria-label={globalPlayAnimations ? 'Pause animations' : 'Play animations'}
          title={globalPlayAnimations ? 'Pause all animations' : 'Play all animations'}
        >
          {globalPlayAnimations ? (
            <Pause className="w-3.5 h-3.5" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
        </button>
        <button
          type="button"
          data-testid="toggle-flow-arrows-btn"
          onClick={onToggleFlowArrows}
          className="oc-dock-btn"
          data-lit={showFlowArrows ? 'true' : 'false'}
          aria-label={showFlowArrows ? 'Hide flow arrows' : 'Show flow arrows'}
          title={showFlowArrows ? 'Hide flow arrows' : 'Show flow arrows'}
        >
          {showFlowArrows ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}
