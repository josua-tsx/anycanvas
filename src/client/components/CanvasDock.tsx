import {
  Eye,
  EyeOff,
  GitBranch,
  Hand,
  HelpCircle,
  ImagePlus,
  Maximize2,
  MessageSquare,
  Minus,
  Monitor,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  Redo2,
  Smartphone,
  StickyNote,
  Tablet,
  Undo2,
} from 'lucide-react';
import { type CSSProperties, type RefObject, useRef, useState } from 'react';
import type { ViewportPreset } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';
import type { ToolMode } from '../lib/iframe-bridge.js';

const DOCK_TOOL_ITEMS = [
  { id: 'select', label: 'Select', digit: '1', shortcut: 'V', icon: MousePointer2 },
  { id: 'hand', label: 'Hand', digit: '2', shortcut: 'H', icon: Hand },
  { id: 'comment', label: 'Comment', digit: '3', shortcut: 'C', icon: MessageSquare },
  { id: 'edit', label: 'Note', digit: '4', shortcut: 'N', icon: StickyNote },
  { id: 'interact', label: 'Interact', digit: '5', shortcut: 'I', icon: MousePointerClick },
  { id: 'flow', label: 'Flow', digit: '6', shortcut: 'F', icon: GitBranch },
] as const;

const RADIAL_ADD_ITEMS: ReadonlyArray<{
  id: 'desktop' | 'tablet' | 'mobile' | 'upload';
  label: string;
  preset?: ViewportPreset;
  icon: typeof Monitor;
  offsetX: number;
  offsetY: number;
}> = [
  {
    id: 'desktop',
    label: 'Desktop',
    preset: 'desktop',
    icon: Monitor,
    offsetX: -124,
    offsetY: -46,
  },
  { id: 'tablet', label: 'Tablet', preset: 'tablet', icon: Tablet, offsetX: -46, offsetY: -86 },
  { id: 'mobile', label: 'Mobile', preset: 'mobile', icon: Smartphone, offsetX: 46, offsetY: -86 },
  { id: 'upload', label: 'Upload Image', icon: ImagePlus, offsetX: 132, offsetY: -46 },
];

export interface CanvasDockProps {
  hasActiveBoard: boolean;
  sidebarCollapsed: boolean;
  rightDrawerWidth: number;
  viewportWidth: number;
  toolMode: ToolMode;
  artboardCount: number;
  canUndo: boolean;
  canRedo: boolean;
  globalPlayAnimations: boolean;
  showFlowArrows: boolean;
  activeFloatingMenu: ActiveFloatingMenu;
  zoomPercentRef: RefObject<HTMLSpanElement | null>;
  zoomPercent: number;
  onSetActiveFloatingMenu: (menu: ActiveFloatingMenu) => void;
  onSelectToolMode: (mode: ToolMode) => void;
  onCreatePresetArtboard: (preset: ViewportPreset) => void;
  onTriggerUploadImage: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitArtboards: () => void;
  onResetZoom: () => void;
  onOpenShortcuts: () => void;
  onToggleGlobalAnimations: () => void;
  onToggleFlowArrows: () => void;
  readOnly?: boolean;
}

export function CanvasDock({
  hasActiveBoard,
  sidebarCollapsed,
  rightDrawerWidth,
  viewportWidth,
  toolMode,
  artboardCount,
  canUndo,
  canRedo,
  globalPlayAnimations,
  showFlowArrows,
  activeFloatingMenu,
  zoomPercentRef,
  zoomPercent,
  onSetActiveFloatingMenu,
  onSelectToolMode,
  onCreatePresetArtboard,
  onTriggerUploadImage,
  onUndo,
  onRedo,
  onZoomOut,
  onZoomIn,
  onFitArtboards,
  onResetZoom,
  onOpenShortcuts,
  onToggleGlobalAnimations,
  onToggleFlowArrows,
  readOnly = false,
}: CanvasDockProps) {
  const [hoveredTip, setHoveredTip] = useState<{
    id: string;
    label: string;
    shortcut?: string;
  } | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);

  const sidebarOffset = sidebarCollapsed ? 0 : 272;
  const freeBottomWidth = Math.max(280, viewportWidth - sidebarOffset - rightDrawerWidth);
  const isPhone = viewportWidth < 640;
  const isCompact = freeBottomWidth < 720;
  const centerX = sidebarOffset + freeBottomWidth / 2;

  const radialOpen = activeFloatingMenu === 'radial-add' && hasActiveBoard;
  const zoomOpen = activeFloatingMenu === 'dock-zoom';
  const zoomPresence = useAnimatedPresence(zoomOpen, 140);

  const baseTools = readOnly
    ? DOCK_TOOL_ITEMS.filter(
        (item) =>
          item.id === 'select' ||
          item.id === 'hand' ||
          item.id === 'comment' ||
          item.id === 'interact',
      )
    : DOCK_TOOL_ITEMS;
  // On phone (<640px), keep a clean centered 6-tool pill [Select, Hand, Comment, Note, Interact, +] with zero right-edge clipping
  const dockTools = isPhone ? baseTools.filter((item) => item.id !== 'flow') : baseTools;
  const activeToolIndex = dockTools.findIndex((item) => item.id === toolMode);
  const btnSizePx = isPhone ? 36 : isCompact ? 30 : 37;
  const btnGapPx = isPhone ? 4 : isCompact ? 1 : 2;

  return (
    <div
      ref={dockRef}
      data-testid="canvas-bottom-dock"
      data-compact={isCompact ? 'true' : 'false'}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute bottom-[18px] z-30 select-none transition-[left] duration-200"
      style={{
        left: `${centerX}px`,
        transform: 'translateX(-50%)',
        maxWidth: `${Math.max(260, freeBottomWidth - 16)}px`,
      }}
    >
      <div
        className={`oc-dock relative flex items-center max-w-full ${
          isPhone
            ? 'h-12 px-2 gap-1'
            : isCompact
              ? 'h-10 px-1.5 gap-0.5'
              : 'h-[49px] px-1.5 gap-0.5'
        }`}
      >
        {/* Tools Group with Sliding Active Indicator */}
        <div
          role="group"
          aria-label="Canvas tool mode"
          className="relative flex items-center"
          style={{ gap: `${btnGapPx}px` }}
        >
          {activeToolIndex >= 0 && (
            <span
              aria-hidden="true"
              className="absolute top-0 bottom-0 rounded-full pointer-events-none transition-transform duration-200"
              style={{
                width: `${btnSizePx}px`,
                background: 'var(--oc-brand)',
                boxShadow: 'var(--oc-sky-cta-shadow)',
                transform: `translateX(${activeToolIndex * (btnSizePx + btnGapPx)}px)`,
                transitionTimingFunction: 'var(--oc-ease-spring)',
              }}
            />
          )}
          {dockTools.map((item) => {
            const Icon = item.icon;
            const isActive = toolMode === item.id;
            const disabled = !hasActiveBoard;
            return (
              <div key={item.id} className="relative">
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={item.label}
                  data-testid={`dock-tool-${item.id}`}
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => onSelectToolMode(item.id)}
                  onMouseEnter={() =>
                    setHoveredTip({ id: item.id, label: item.label, shortcut: item.shortcut })
                  }
                  onMouseLeave={() => setHoveredTip((prev) => (prev?.id === item.id ? null : prev))}
                  onFocus={() =>
                    setHoveredTip({ id: item.id, label: item.label, shortcut: item.shortcut })
                  }
                  onBlur={() => setHoveredTip((prev) => (prev?.id === item.id ? null : prev))}
                  className="relative z-10 inline-flex items-center justify-center rounded-full cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                  style={{
                    width: `${btnSizePx}px`,
                    height: `${btnSizePx}px`,
                    color: isActive ? '#ffffff' : 'var(--oc-text-muted)',
                  }}
                >
                  <Icon className={isPhone ? 'w-4 h-4' : isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                  {!isPhone && !isCompact && (
                    <span
                      data-testid={`dock-digit-${item.digit}`}
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-[3px] right-[5px] text-[9px] oc-font-mono tabular-nums leading-none"
                      style={{
                        color: isActive ? '#ffffff' : 'var(--oc-text-subtle)',
                        opacity: isActive ? 0.85 : 0.72,
                      }}
                    >
                      {item.digit}
                    </span>
                  )}
                </button>
                {hoveredTip?.id === item.id && (
                  <div
                    role="tooltip"
                    data-testid={`dock-tooltip-${item.id}`}
                    className="oc-dock-tooltip oc-pop-in pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 px-2.5 py-1 rounded-full whitespace-nowrap flex items-center gap-1.5 text-[11px] font-medium z-50"
                  >
                    <span>{item.label}</span>
                    <kbd className="oc-font-mono text-[10px] px-1.5 py-0.2 rounded-full">
                      {item.digit}
                    </kbd>
                    <kbd className="oc-font-mono text-[10px] px-1.5 py-0.2 rounded-full">
                      {item.shortcut}
                    </kbd>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <span className="w-px h-4 mx-0.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

        {!readOnly && (
          <>
            {/* Integrated Spring Radial "+" Quick-Add Orb */}
            <div className="relative" data-floating-menu="radial-add">
              <button
                type="button"
                data-testid="dock-radial-add-btn"
                aria-label="Quick add screen or image"
                aria-expanded={radialOpen}
                disabled={!hasActiveBoard}
                onClick={() => onSetActiveFloatingMenu(radialOpen ? 'none' : 'radial-add')}
                onMouseEnter={() => setHoveredTip({ id: 'radial-add', label: 'Add Screen' })}
                onMouseLeave={() =>
                  setHoveredTip((prev) => (prev?.id === 'radial-add' ? null : prev))
                }
                onFocus={() => setHoveredTip({ id: 'radial-add', label: 'Add Screen' })}
                onBlur={() => setHoveredTip((prev) => (prev?.id === 'radial-add' ? null : prev))}
                className="relative inline-flex items-center justify-center rounded-full cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors mx-1.5"
                style={{
                  width: `${btnSizePx}px`,
                  height: `${btnSizePx}px`,
                  background: radialOpen ? 'var(--oc-brand)' : 'var(--oc-active)',
                  color: radialOpen ? '#ffffff' : 'var(--oc-text)',
                }}
              >
                <Plus
                  className={`${isPhone ? 'w-4 h-4' : isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} transition-transform duration-200`}
                  style={{
                    transform: radialOpen ? 'rotate(45deg)' : 'rotate(0deg)',
                    transitionTimingFunction: 'var(--oc-ease-spring)',
                  }}
                />
                {!isPhone && !isCompact && (
                  <span
                    data-testid="dock-digit-7"
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-[3px] right-[5px] text-[9px] oc-font-mono tabular-nums leading-none"
                    style={{
                      color: radialOpen ? '#ffffff' : 'var(--oc-text-subtle)',
                      opacity: radialOpen ? 0.85 : 0.72,
                    }}
                  >
                    7
                  </span>
                )}
              </button>

              {hoveredTip?.id === 'radial-add' && !radialOpen && (
                <div
                  role="tooltip"
                  data-testid="dock-tooltip-radial-add"
                  className="oc-dock-tooltip oc-pop-in pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 px-2.5 py-1 rounded-full whitespace-nowrap flex items-center gap-1.5 text-[11px] font-medium z-50"
                >
                  <span>Add Screen</span>
                  <kbd className="oc-font-mono text-[10px] px-1.5 py-0.2 rounded-full">7</kbd>
                </div>
              )}

              {radialOpen &&
                (isPhone ? (
                  <div
                    data-testid="dock-radial-arc"
                    className="oc-glass-panel oc-pop-in pointer-events-auto absolute bottom-full right-0 mb-3 p-1.5 rounded-2xl border grid grid-cols-2 gap-1.5 w-[240px] z-50"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border-strong)',
                      boxShadow: 'var(--oc-shadow)',
                    }}
                  >
                    {RADIAL_ADD_ITEMS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`radial-add-${item.id}`}
                          aria-label={item.label}
                          onClick={() => {
                            if (item.preset) {
                              onCreatePresetArtboard(item.preset);
                            } else {
                              onTriggerUploadImage();
                            }
                            onSetActiveFloatingMenu('none');
                          }}
                          className="h-9 px-2.5 rounded-xl border flex items-center gap-1.5 text-[11.5px] font-semibold whitespace-nowrap cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                          style={{
                            background: 'var(--oc-surface-2)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text)',
                          }}
                        >
                          <Icon
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--oc-accent)' }}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    data-testid="dock-radial-arc"
                    className="absolute left-1/2 top-1/2 pointer-events-none z-50"
                  >
                    {RADIAL_ADD_ITEMS.map((item, idx) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`radial-add-${item.id}`}
                          aria-label={item.label}
                          onClick={() => {
                            if (item.preset) {
                              onCreatePresetArtboard(item.preset);
                            } else {
                              onTriggerUploadImage();
                            }
                            onSetActiveFloatingMenu('none');
                          }}
                          className="oc-radial-chip pointer-events-auto absolute h-9 px-3 rounded-full border flex items-center gap-1.5 text-[11.5px] font-semibold whitespace-nowrap cursor-pointer hover:scale-105 transition-transform"
                          style={
                            {
                              '--i': idx,
                              left: `${item.offsetX}px`,
                              top: `${item.offsetY}px`,
                              background: 'var(--oc-surface)',
                              borderColor: 'var(--oc-border-strong)',
                              boxShadow: 'var(--oc-shadow)',
                              color: 'var(--oc-text)',
                            } as CSSProperties
                          }
                        >
                          <Icon className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
            </div>

            {!isPhone && (
              <>
                <span
                  className="w-px h-4 mx-0.5 shrink-0"
                  style={{ background: 'var(--oc-border)' }}
                />

                {/* Undo / Redo */}
                <div className="flex items-center" style={{ gap: `${btnGapPx}px` }}>
                  <button
                    type="button"
                    aria-label="Undo"
                    disabled={!hasActiveBoard || !canUndo}
                    onClick={onUndo}
                    onMouseEnter={() =>
                      setHoveredTip({ id: 'undo', label: 'Undo', shortcut: '⌘Z' })
                    }
                    onMouseLeave={() =>
                      setHoveredTip((prev) => (prev?.id === 'undo' ? null : prev))
                    }
                    className="oc-dock-btn disabled:opacity-30 disabled:cursor-not-allowed"
                    style={{ width: `${btnSizePx}px`, height: `${btnSizePx}px` }}
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Redo"
                    disabled={!hasActiveBoard || !canRedo}
                    onClick={onRedo}
                    onMouseEnter={() =>
                      setHoveredTip({ id: 'redo', label: 'Redo', shortcut: '⇧⌘Z' })
                    }
                    onMouseLeave={() =>
                      setHoveredTip((prev) => (prev?.id === 'redo' ? null : prev))
                    }
                    className="oc-dock-btn disabled:opacity-30 disabled:cursor-not-allowed"
                    style={{ width: `${btnSizePx}px`, height: `${btnSizePx}px` }}
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {!isPhone && (
          <>
            <span className="w-px h-4 mx-0.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

            {/* Zoom% Popover Trigger */}
            <div className="relative" data-floating-menu="dock-zoom">
              <button
                type="button"
                data-testid="dock-zoom-trigger"
                aria-label="Zoom options"
                aria-expanded={zoomOpen}
                disabled={!hasActiveBoard}
                onClick={() => onSetActiveFloatingMenu(zoomOpen ? 'none' : 'dock-zoom')}
                className={`h-8 rounded-full oc-font-mono tabular-nums text-[11px] font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors ${
                  isCompact ? 'px-1.5' : 'px-2.5'
                }`}
                style={{
                  background: zoomOpen ? 'var(--oc-pill-active)' : 'transparent',
                  color: 'var(--oc-text)',
                }}
              >
                <span ref={zoomPercentRef} data-testid="zoom-percent">
                  {zoomPercent}%
                </span>
              </button>

              {zoomPresence.mounted && (
                <div
                  data-testid="dock-zoom-popover"
                  data-state={zoomPresence.state}
                  data-origin="bottom-right"
                  className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade absolute bottom-full right-0 mb-2.5 w-48 rounded-2xl p-1.5 z-50 flex flex-col gap-0.5"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <button
                    type="button"
                    aria-label="Zoom out"
                    onClick={() => onZoomOut()}
                    className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <span className="flex items-center gap-2">
                      <Minus className="w-3.5 h-3.5" />
                      <span>Zoom out</span>
                    </span>
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      -
                    </kbd>
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in"
                    onClick={() => onZoomIn()}
                    className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <span className="flex items-center gap-2">
                      <Plus className="w-3.5 h-3.5" />
                      <span>Zoom in</span>
                    </span>
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      +
                    </kbd>
                  </button>
                  <button
                    type="button"
                    aria-label="Fit to screen"
                    disabled={artboardCount === 0}
                    onClick={() => {
                      onFitArtboards();
                      onSetActiveFloatingMenu('none');
                    }}
                    className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer disabled:opacity-40"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <span className="flex items-center gap-2">
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Fit to screen</span>
                    </span>
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      ⇧1
                    </kbd>
                  </button>
                  <button
                    type="button"
                    aria-label="Reset zoom"
                    onClick={() => {
                      onResetZoom();
                      onSetActiveFloatingMenu('none');
                    }}
                    className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <span>Zoom to 100%</span>
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      ⌘0
                    </kbd>
                  </button>

                  <div
                    className="pt-1 mt-1 flex flex-col gap-0.5"
                    style={{ borderTop: '1px solid var(--oc-border)' }}
                  >
                    <button
                      type="button"
                      aria-label={globalPlayAnimations ? 'Pause animations' : 'Play animations'}
                      onClick={onToggleGlobalAnimations}
                      className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                      style={{ color: 'var(--oc-text)' }}
                    >
                      <span className="flex items-center gap-2">
                        {globalPlayAnimations ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        <span>{globalPlayAnimations ? 'Pause Animations' : 'Play Animations'}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="toggle-flow-arrows-btn"
                      aria-label={showFlowArrows ? 'Hide flow arrows' : 'Show flow arrows'}
                      onClick={onToggleFlowArrows}
                      className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                      style={{ color: 'var(--oc-text)' }}
                    >
                      <span className="flex items-center gap-2">
                        {showFlowArrows ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                        <span>{showFlowArrows ? 'Hide Flow Arrows' : 'Show Flow Arrows'}</span>
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* "?" Keyboard Shortcuts Trigger */}
            <button
              type="button"
              data-testid="dock-help-trigger"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={() => {
                onSetActiveFloatingMenu('none');
                onOpenShortcuts();
              }}
              className="oc-dock-btn"
              style={{
                width: `${btnSizePx}px`,
                height: `${btnSizePx}px`,
                color: 'var(--oc-text-muted)',
              }}
            >
              <HelpCircle className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
