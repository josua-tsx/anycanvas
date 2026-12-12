import {
  Compass,
  Eye,
  EyeOff,
  GitBranch,
  Hand,
  HelpCircle,
  ImagePlus,
  Keyboard,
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
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { ViewportPreset } from '../../shared/types.js';
import type { ToolMode } from '../lib/iframe-bridge.js';
import type { UiThemePreference } from '../lib/ui-prefs.js';

export type ActiveFloatingMenu =
  | 'none'
  | 'utility-help'
  | 'dock-zoom'
  | 'radial-add'
  | 'screen-actions';

const DOCK_TOOL_ITEMS = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: MousePointer2 },
  { id: 'hand', label: 'Hand', shortcut: 'H', icon: Hand },
  { id: 'comment', label: 'Comment', shortcut: 'C', icon: MessageSquare },
  { id: 'edit', label: 'Note', shortcut: 'N', icon: StickyNote },
  { id: 'interact', label: 'Interact', shortcut: 'I', icon: MousePointerClick },
  { id: 'flow', label: 'Flow', shortcut: 'F', icon: GitBranch },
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
  themePref: UiThemePreference;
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
  onSelectTheme: (pref: UiThemePreference) => void;
  onOpenShortcuts: () => void;
  onOpenQuickTour: () => void;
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
  themePref,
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
  onSelectTheme,
  onOpenShortcuts,
  onOpenQuickTour,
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

  const sidebarOffset = sidebarCollapsed ? 12 : 272;
  const freeBottomWidth = Math.max(280, viewportWidth - sidebarOffset - rightDrawerWidth);
  const isCompact = freeBottomWidth < 720;
  const centerX = sidebarOffset + freeBottomWidth / 2;

  const radialOpen = activeFloatingMenu === 'radial-add' && hasActiveBoard;
  const zoomOpen = activeFloatingMenu === 'dock-zoom';
  const helpOpen = activeFloatingMenu === 'utility-help';

  useEffect(() => {
    if (!radialOpen && !zoomOpen && !helpOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        onSetActiveFloatingMenu('none');
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [radialOpen, zoomOpen, helpOpen, onSetActiveFloatingMenu]);

  const dockTools = readOnly
    ? DOCK_TOOL_ITEMS.filter(
        (item) =>
          item.id === 'select' ||
          item.id === 'hand' ||
          item.id === 'comment' ||
          item.id === 'interact',
      )
    : DOCK_TOOL_ITEMS;
  const activeToolIndex = dockTools.findIndex((item) => item.id === toolMode);
  const btnSizePx = isCompact ? 24 : 34;
  const btnGapPx = isCompact ? 1 : 2;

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
        className={`oc-dock relative flex items-center ${
          isCompact ? 'h-9 px-1 gap-0.5' : 'h-[46px] px-[7px] gap-1'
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
                  <Icon className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                </button>
                {hoveredTip?.id === item.id && (
                  <div
                    role="tooltip"
                    data-testid={`dock-tooltip-${item.id}`}
                    className="oc-dock-tooltip oc-pop-in pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 px-2.5 py-1 rounded-full whitespace-nowrap flex items-center gap-1.5 text-[11px] font-medium z-50"
                  >
                    <span>{item.label}</span>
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
            <div className="relative">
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
                className="inline-flex items-center justify-center rounded-full cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-transform duration-200"
                style={{
                  width: `${btnSizePx}px`,
                  height: `${btnSizePx}px`,
                  background: radialOpen ? 'var(--oc-brand)' : 'var(--oc-orb)',
                  color: radialOpen ? '#ffffff' : 'var(--oc-text)',
                  transform: radialOpen ? 'rotate(45deg)' : 'rotate(0deg)',
                  transitionTimingFunction: 'var(--oc-ease-spring)',
                }}
              >
                <Plus className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
              </button>

              {hoveredTip?.id === 'radial-add' && !radialOpen && (
                <div
                  role="tooltip"
                  className="oc-dock-tooltip oc-pop-in pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 px-2.5 py-1 rounded-full whitespace-nowrap text-[11px] font-medium z-50"
                >
                  Add Screen
                </div>
              )}

              {radialOpen && (
                <div
                  data-testid="dock-radial-arc"
                  className="absolute left-1/2 top-1/2 pointer-events-none z-50"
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
                        className="oc-pop-in pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 h-9 px-3 rounded-full border flex items-center gap-1.5 text-[11.5px] font-semibold whitespace-nowrap cursor-pointer hover:scale-105 transition-transform"
                        style={{
                          left: `${item.offsetX}px`,
                          top: `${item.offsetY}px`,
                          background: 'var(--oc-surface)',
                          borderColor: 'var(--oc-border-strong)',
                          boxShadow: 'var(--oc-shadow)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        <Icon className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <span className="w-px h-4 mx-0.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

            {/* Undo / Redo */}
            <div className="flex items-center" style={{ gap: `${btnGapPx}px` }}>
              <button
                type="button"
                aria-label="Undo"
                disabled={!hasActiveBoard || !canUndo}
                onClick={onUndo}
                onMouseEnter={() => setHoveredTip({ id: 'undo', label: 'Undo', shortcut: '⌘Z' })}
                onMouseLeave={() => setHoveredTip((prev) => (prev?.id === 'undo' ? null : prev))}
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
                onMouseEnter={() => setHoveredTip({ id: 'redo', label: 'Redo', shortcut: '⇧⌘Z' })}
                onMouseLeave={() => setHoveredTip((prev) => (prev?.id === 'redo' ? null : prev))}
                className="oc-dock-btn disabled:opacity-30 disabled:cursor-not-allowed"
                style={{ width: `${btnSizePx}px`, height: `${btnSizePx}px` }}
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}

        <span className="w-px h-4 mx-0.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

        {/* Zoom% Popover Trigger */}
        <div className="relative">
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

          {zoomOpen && (
            <div
              data-testid="dock-zoom-popover"
              className="oc-glass-panel oc-pop-in absolute bottom-full right-0 mb-2.5 w-48 rounded-2xl p-1.5 z-50 flex flex-col gap-0.5"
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
            </div>
          )}
        </div>

        {/* "?" Utility Popover Trigger */}
        <div className="relative">
          <button
            type="button"
            data-testid="dock-help-trigger"
            aria-label="Help and display"
            aria-expanded={helpOpen}
            onClick={() => onSetActiveFloatingMenu(helpOpen ? 'none' : 'utility-help')}
            className="oc-dock-btn"
            style={{
              width: `${btnSizePx}px`,
              height: `${btnSizePx}px`,
              background: helpOpen ? 'var(--oc-pill-active)' : undefined,
              color: helpOpen ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          {helpOpen && (
            <div
              data-testid="dock-help-popover"
              className="oc-glass-panel oc-pop-in absolute bottom-full right-0 mb-2.5 w-60 rounded-2xl p-2 z-50 flex flex-col gap-1"
              style={{ color: 'var(--oc-text)' }}
            >
              <button
                type="button"
                data-testid="help-quick-tour-btn"
                onClick={() => {
                  onSetActiveFloatingMenu('none');
                  onOpenQuickTour();
                }}
                className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                style={{ color: 'var(--oc-text)' }}
              >
                <span className="flex items-center gap-2">
                  <Compass className="w-3.5 h-3.5" />
                  <span>Quick Tour</span>
                </span>
              </button>

              <button
                type="button"
                data-testid="help-shortcuts-btn"
                onClick={() => {
                  onSetActiveFloatingMenu('none');
                  onOpenShortcuts();
                }}
                className="h-8 px-2.5 rounded-xl flex items-center justify-between text-[12px] cursor-pointer"
                style={{ color: 'var(--oc-text)' }}
              >
                <span className="flex items-center gap-2">
                  <Keyboard className="w-3.5 h-3.5" />
                  <span>Keyboard Shortcuts</span>
                </span>
                <kbd
                  className="oc-font-mono text-[10px]"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  ?
                </kbd>
              </button>

              <div
                className="my-1 px-2 pt-1.5 pb-1 flex flex-col gap-1.5"
                style={{ borderTop: '1px solid var(--oc-border)' }}
              >
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  Theme
                </span>
                <div
                  role="group"
                  aria-label="Theme preference"
                  className="grid grid-cols-3 gap-1 p-0.5 rounded-full"
                  style={{ background: 'var(--oc-surface-2)' }}
                >
                  {(['light', 'system', 'dark'] as const).map((pref) => {
                    const active = themePref === pref;
                    return (
                      <button
                        key={pref}
                        type="button"
                        data-testid={`theme-option-${pref}`}
                        aria-pressed={active}
                        onClick={() => onSelectTheme(pref)}
                        className="h-6 rounded-full text-[11px] font-medium capitalize cursor-pointer transition-colors"
                        style={{
                          background: active ? 'var(--oc-surface)' : 'transparent',
                          color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                          boxShadow: active ? 'var(--oc-specular)' : 'none',
                        }}
                      >
                        {pref}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className="pt-1 flex flex-col gap-0.5"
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
      </div>
    </div>
  );
}
