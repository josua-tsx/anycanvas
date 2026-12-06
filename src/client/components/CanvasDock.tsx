import {
  ClipboardCopy,
  Columns2,
  Download,
  FileText,
  FolderPlus,
  Hand,
  Maximize2,
  MessageSquare,
  Minus,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scan,
  SlidersHorizontal,
  SquarePlus,
  Type,
} from 'lucide-react';
import type { RefObject } from 'react';
import type { ViewportPreset } from '../../shared/types.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import type { ToolMode } from '../lib/iframe-bridge.js';

const TOOL_MODE_ITEMS = [
  { id: 'select', label: 'Select', title: 'Select (V)', icon: MousePointer2 },
  { id: 'hand', label: 'Hand', title: 'Hand Pan (H)', icon: Hand },
  {
    id: 'artboard',
    label: 'Draw Artboard',
    title: 'Draw Artboard (A)',
    icon: SquarePlus,
  },
  {
    id: 'section',
    label: 'Section',
    title: 'Draw Section (S)',
    icon: FolderPlus,
  },
  {
    id: 'comment',
    label: 'Comment',
    title: 'Comment (C)',
    icon: MessageSquare,
  },
  {
    id: 'edit',
    label: 'Edit Text',
    title: 'Edit Text / Place Label (T)',
    icon: Type,
  },
  {
    id: 'interact',
    label: 'Interact',
    title: 'Live Interact (I)',
    icon: MousePointerClick,
  },
] as const;

const NEW_ARTBOARD_PRESETS: ReadonlyArray<readonly [ViewportPreset, string]> = [
  ['desktop', 'Blank Desktop (1280×800)'],
  ['tablet', 'Blank Tablet (768×800)'],
  ['mobile', 'Blank Mobile (390×800)'],
];

export interface CanvasDockProps {
  boardId: string;
  dockShifted: boolean;
  toolMode: ToolMode;
  artboardCount: number;
  globalPlayAnimations: boolean;
  canCompare: boolean;
  compareCount: number;
  rightDrawer: RightDrawerKind;
  openCommentCount: number;
  showPresetMenu: boolean;
  zoomPercentRef: RefObject<HTMLSpanElement | null>;
  zoomPercent: number;
  onSelectToolMode: (mode: ToolMode) => void;
  onOpenSingleView: () => void;
  onToggleGlobalAnimations: () => void;
  onOpenCompare: () => void;
  onToggleTweaks: () => void;
  onToggleComments: () => void;
  onToggleDesignSystem: () => void;
  onTogglePresetMenu: () => void;
  onCreatePresetArtboard: (preset: ViewportPreset) => void;
  onStartDrawArtboard: () => void;
  onCopyFeedbackPrompt: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitArtboards: () => void;
  onResetZoom: () => void;
}

export function CanvasDock({
  boardId,
  dockShifted,
  toolMode,
  artboardCount,
  globalPlayAnimations,
  canCompare,
  compareCount,
  rightDrawer,
  openCommentCount,
  showPresetMenu,
  zoomPercentRef,
  zoomPercent,
  onSelectToolMode,
  onOpenSingleView,
  onToggleGlobalAnimations,
  onOpenCompare,
  onToggleTweaks,
  onToggleComments,
  onToggleDesignSystem,
  onTogglePresetMenu,
  onCreatePresetArtboard,
  onStartDrawArtboard,
  onCopyFeedbackPrompt,
  onZoomOut,
  onZoomIn,
  onFitArtboards,
  onResetZoom,
}: CanvasDockProps) {
  return (
    <div
      className={`absolute bottom-5 z-20 flex items-center gap-2 ${
        dockShifted ? 'left-6' : 'left-1/2 -translate-x-1/2'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="oc-dock flex items-center h-11 pl-1.5 pr-1.5 gap-0.5 relative">
        <div role="group" aria-label="Canvas tool mode" className="flex items-center gap-0.5">
          {TOOL_MODE_ITEMS.map((item) => {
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
        <span className="w-px h-4 mx-1" style={{ background: 'var(--oc-dock-line)' }} />
        <button
          type="button"
          disabled={artboardCount === 0}
          onClick={onOpenSingleView}
          className="oc-dock-btn disabled:opacity-40"
          aria-label="Single View"
          title="Single View"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onToggleGlobalAnimations}
          className="oc-dock-btn"
          aria-label="Toggle animations"
          title={
            globalPlayAnimations
              ? 'Pause all animations'
              : 'Play all animations (paused by default)'
          }
          data-lit={globalPlayAnimations ? 'true' : 'false'}
        >
          {globalPlayAnimations ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        </button>
        <button
          type="button"
          disabled={!canCompare}
          onClick={onOpenCompare}
          className="oc-dock-btn disabled:opacity-40"
          aria-label={`Compare (${compareCount}/2)`}
          title="2-Up Compare"
        >
          <Columns2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Tweaks"
          title="Tweaks"
          onClick={onToggleTweaks}
          className="oc-dock-btn"
          data-lit={rightDrawer === 'tweaks' ? 'true' : 'false'}
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label={`Comments (${openCommentCount})`}
          title="All Comments"
          onClick={onToggleComments}
          className="oc-dock-btn relative"
          data-lit={rightDrawer === 'comments' ? 'true' : 'false'}
        >
          <MessageSquare className="w-4 h-4" />
          {openCommentCount > 0 && (
            <span
              className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full text-[9px] font-bold text-white flex items-center justify-center"
              style={{ background: 'var(--oc-brand)' }}
            >
              {openCommentCount}
            </span>
          )}
        </button>
        <button
          type="button"
          aria-label="Design System"
          title="Design System"
          onClick={onToggleDesignSystem}
          className="oc-dock-btn"
          data-lit={rightDrawer === 'design-system' ? 'true' : 'false'}
        >
          <FileText className="w-4 h-4" />
        </button>
        <div className="relative">
          <button
            type="button"
            aria-label="New Artboard"
            title="Create Blank Artboard"
            onClick={onTogglePresetMenu}
            className="oc-dock-btn"
            data-lit={showPresetMenu ? 'true' : 'false'}
          >
            <Plus className="w-4 h-4" />
          </button>
          {showPresetMenu && (
            <div
              data-testid="new-artboard-menu"
              className="absolute bottom-12 right-0 w-48 rounded-xl py-1.5 shadow-2xl text-xs"
              style={{
                background: '#1c1916',
                border: '1px solid var(--oc-dock-line)',
                color: 'var(--oc-ink)',
              }}
            >
              {NEW_ARTBOARD_PRESETS.map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onCreatePresetArtboard(preset)}
                  className="w-full px-3 py-1.5 text-left hover:bg-white/10 cursor-pointer"
                >
                  {label}
                </button>
              ))}
              <div className="my-1 h-px mx-2" style={{ background: 'var(--oc-hair)' }} />
              <button
                type="button"
                onClick={onStartDrawArtboard}
                className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-white/10 cursor-pointer"
              >
                <span>Draw custom box</span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--oc-mute)' }}>
                  A
                </span>
              </button>
            </div>
          )}
        </div>
        <a
          href={`/api/boards/${encodeURIComponent(boardId)}/handoff.zip`}
          download
          aria-label="Export Handoff"
          title="Export Board Handoff (.zip)"
          className="oc-dock-btn"
        >
          <Download className="w-4 h-4" />
        </a>
        <span className="w-px h-4 mx-1" style={{ background: 'var(--oc-dock-line)' }} />
        <button
          type="button"
          onClick={onCopyFeedbackPrompt}
          className="h-8 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          style={{ background: 'var(--oc-cream)', color: '#1e1914' }}
        >
          <ClipboardCopy className="w-3.5 h-3.5" />
          Copy
        </button>
      </div>
      <div
        className="oc-dock h-11 px-1.5 flex items-center gap-0.5 font-mono text-[11px]"
        style={{ color: 'var(--oc-dock-mute)' }}
      >
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={onZoomOut}
          className="p-1 cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span ref={zoomPercentRef} data-testid="zoom-percent" className="px-1">
          {zoomPercent}%
        </span>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={onZoomIn}
          className="p-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Fit artboards"
          title="Fit all artboards (⇧1)"
          onClick={onFitArtboards}
          className="p-1 cursor-pointer"
        >
          <Scan className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Reset zoom"
          title="Reset zoom (⌘0)"
          onClick={onResetZoom}
          className="p-1 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
