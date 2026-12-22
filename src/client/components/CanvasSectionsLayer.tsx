import { Check, Folder, Palette, Pencil, Ungroup } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useEffect, useState } from 'react';
import {
  normalizeSectionColor,
  SECTION_COLOR_PALETTE,
  type SectionColorId,
} from '../../shared/section-colors.js';
import type { Artboard } from '../../shared/types.js';
import type { CanvasSection } from '../lib/board-meta.js';
import { isArtboardInSection, type SectionResizeHandle } from '../lib/section-geometry.js';

export interface CanvasSectionsLayerProps {
  sections: CanvasSection[];
  artboards: Artboard[];
  selectedSectionId: string | null;
  zoom: number;
  invZoom: number;
  editingSectionId: string | null;
  sectionDraftTitle: string;
  readOnly?: boolean;
  onSelectSection: (sectionId: string) => void;
  onStartDrag: (section: CanvasSection, e: ReactPointerEvent<HTMLDivElement>) => void;
  onStartResize: (
    section: CanvasSection,
    handle: SectionResizeHandle,
    e: ReactPointerEvent<HTMLDivElement>,
  ) => void;
  onBeginEdit: (section: CanvasSection) => void;
  onChangeDraftTitle: (value: string) => void;
  onCommitEdit: (section: CanvasSection) => void;
  onCancelEdit: () => void;
  onChangeColor?: (section: CanvasSection, color: SectionColorId) => void;
  onDeleteSection: (section: CanvasSection) => void;
}

const CORNER_HANDLES: ReadonlyArray<{
  handle: SectionResizeHandle;
  posClass: string;
  cursor: string;
}> = [
  { handle: 'nw', posClass: '-top-1.5 -left-1.5', cursor: 'nwse-resize' },
  { handle: 'ne', posClass: '-top-1.5 -right-1.5', cursor: 'nesw-resize' },
  { handle: 'sw', posClass: '-bottom-1.5 -left-1.5', cursor: 'nesw-resize' },
  { handle: 'se', posClass: '-bottom-1.5 -right-1.5', cursor: 'nwse-resize' },
];

export function CanvasSectionsLayer({
  sections,
  artboards,
  selectedSectionId,
  zoom,
  invZoom,
  editingSectionId,
  sectionDraftTitle,
  readOnly = false,
  onSelectSection,
  onStartDrag,
  onStartResize,
  onBeginEdit,
  onChangeDraftTitle,
  onCommitEdit,
  onCancelEdit,
  onChangeColor,
  onDeleteSection,
}: CanvasSectionsLayerProps) {
  const [openColorPickerId, setOpenColorPickerId] = useState<string | null>(null);
  const pillScale = zoom < 0.65 ? Math.min(2.2, 0.65 / Math.max(zoom, 0.1)) : 1;
  const handlePx = Math.max(10, Math.round(12 * invZoom));

  useEffect(() => {
    if (!openColorPickerId) {
      return;
    }
    const onPointerDown = () => setOpenColorPickerId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenColorPickerId(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openColorPickerId]);

  useEffect(() => {
    if (openColorPickerId && openColorPickerId !== selectedSectionId) {
      setOpenColorPickerId(null);
    }
  }, [openColorPickerId, selectedSectionId]);

  return (
    <>
      {sections.map((section) => {
        const isSelected = selectedSectionId === section.id;
        const colorId = normalizeSectionColor(section.color);
        const count = artboards.filter((a) => isArtboardInSection(a, section)).length;
        const colorPickerOpen = openColorPickerId === section.id;
        return (
          <div
            key={section.id}
            data-section-id={section.id}
            data-section-color={colorId}
            data-testid={`canvas-section-${section.id}`}
            data-selected={isSelected ? 'true' : 'false'}
            style={{
              left: `${section.x}px`,
              top: `${section.y}px`,
              width: `${section.width}px`,
              height: `${section.height}px`,
              zIndex: isSelected ? 1 : 0,
              borderColor: 'var(--oc-section-border)',
              background: 'var(--oc-section-tint)',
              boxShadow: isSelected ? 'var(--oc-section-halo)' : 'none',
              borderWidth: `${Math.max(1.5, (isSelected ? 2 : 1.5) * invZoom)}px`,
            }}
            className="group/sec absolute rounded-[26px] border backdrop-blur-[2px] pointer-events-none"
          >
            {/* Interactive Border Hit Strip for Selection */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectSection(section.id);
              }}
              className="pointer-events-auto absolute inset-0 rounded-[26px]"
              style={{
                clipPath:
                  'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 14px, 14px 14px, 14px calc(100% - 14px), calc(100% - 14px) calc(100% - 14px), calc(100% - 14px) 14px, 0% 14px)',
              }}
            />

            {/* Floating Top-Left Section Pill Header (calm when unselected, floating toolbar above frame when selected) */}
            <div
              data-testid={`section-pill-${section.id}`}
              onPointerDown={(e) => {
                onSelectSection(section.id);
                if (!readOnly) {
                  onStartDrag(section, e);
                }
              }}
              className={`oc-glass-pill pointer-events-auto absolute z-10 rounded-full inline-flex items-center gap-1.5 text-[12px] font-semibold select-none transition-[top,left,height] ${
                isSelected || editingSectionId === section.id
                  ? '-top-[44px] left-0 h-[34px] pl-3 pr-2 shadow-lg'
                  : '-top-[15px] left-[16px] h-[28px] px-2.5'
              } ${readOnly ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'}`}
              style={{
                background: 'var(--oc-surface)',
                borderColor: isSelected ? 'var(--oc-border-strong)' : 'var(--oc-section-border)',
                color: 'var(--oc-text)',
                transform: `scale(${pillScale})`,
                transformOrigin: 'bottom left',
              }}
            >
              <Folder
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--oc-section-accent)' }}
              />
              {editingSectionId === section.id && !readOnly ? (
                <input
                  type="text"
                  autoFocus
                  data-testid={`section-title-input-${section.id}`}
                  value={sectionDraftTitle}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => onChangeDraftTitle(e.target.value)}
                  onBlur={() => onCommitEdit(section)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      (e.target as HTMLInputElement).blur();
                    } else if (e.key === 'Escape') {
                      onCancelEdit();
                    }
                  }}
                  className="h-5 px-1.5 rounded text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] min-w-[90px]"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-section-border)',
                    color: 'var(--oc-text)',
                  }}
                />
              ) : (
                <span
                  data-testid={`section-title-${section.id}`}
                  onDoubleClick={(e) => {
                    if (readOnly) return;
                    e.stopPropagation();
                    onBeginEdit(section);
                  }}
                  className="truncate max-w-[180px]"
                >
                  {section.title}
                </span>
              )}
              <span
                className="oc-font-mono tabular-nums text-[11px] font-medium"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {count}
              </span>

              {!readOnly && isSelected && editingSectionId !== section.id && (
                <>
                  <button
                    type="button"
                    data-testid={`section-rename-btn-${section.id}`}
                    aria-label={`Rename ${section.title}`}
                    title={`Rename ${section.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectSection(section.id);
                      onBeginEdit(section);
                    }}
                    className="h-6 w-6 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>

                  {onChangeColor && (
                    <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        data-testid={`section-color-btn-${section.id}`}
                        aria-label={`Change color for ${section.title}`}
                        aria-expanded={colorPickerOpen}
                        title="Section color"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectSection(section.id);
                          setOpenColorPickerId((prev) => (prev === section.id ? null : section.id));
                        }}
                        className="h-6 w-6 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                        style={{ color: 'var(--oc-section-accent)' }}
                      >
                        <Palette className="w-3.5 h-3.5" />
                      </button>

                      {colorPickerOpen && (
                        <div
                          role="radiogroup"
                          aria-label={`Color swatches for ${section.title}`}
                          data-testid={`section-color-picker-${section.id}`}
                          className="oc-glass-panel absolute left-0 top-8 z-30 rounded-full p-1.5 inline-flex items-center gap-1.5 border shadow-lg"
                          style={{
                            background: 'var(--oc-surface)',
                            borderColor: 'var(--oc-border-strong)',
                          }}
                        >
                          {SECTION_COLOR_PALETTE.map((swatch) => {
                            const active = colorId === swatch.id;
                            return (
                              <button
                                key={swatch.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                aria-label={`${swatch.label} section color`}
                                title={swatch.label}
                                data-section-color={swatch.id}
                                data-testid={`section-color-swatch-${section.id}-${swatch.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onChangeColor(section, swatch.id);
                                  setOpenColorPickerId(null);
                                }}
                                className="w-5 h-5 rounded-full inline-flex items-center justify-center cursor-pointer transition-transform hover:scale-110 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                                style={{
                                  background: 'var(--oc-section-swatch)',
                                  border: active
                                    ? '2px solid var(--oc-text)'
                                    : '1px solid var(--oc-border)',
                                }}
                              >
                                {active && (
                                  <Check
                                    className="w-3 h-3"
                                    style={{ color: 'var(--oc-bg)' }}
                                    strokeWidth={3}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid={`section-ungroup-btn-${section.id}`}
                    aria-label={`Ungroup ${section.title}`}
                    title={`Ungroup ${section.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSection(section);
                    }}
                    className="h-6 px-2 rounded-full inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                    style={{ background: 'var(--oc-orb)', color: 'var(--oc-text-muted)' }}
                  >
                    <Ungroup className="w-3 h-3" />
                    <span>Ungroup</span>
                  </button>
                </>
              )}
            </div>

            {/* 4 Corner Rounded-Square Resize Handles when selected */}
            {isSelected &&
              !readOnly &&
              CORNER_HANDLES.map(({ handle, posClass, cursor }) => (
                <div
                  key={handle}
                  data-testid={`section-resize-${handle}-${section.id}`}
                  onPointerDown={(e) => onStartResize(section, handle, e)}
                  style={{
                    width: `${handlePx}px`,
                    height: `${handlePx}px`,
                    cursor,
                    background: 'var(--oc-surface)',
                    border: `${Math.max(2, 2 * invZoom)}px solid var(--oc-section-accent)`,
                  }}
                  className={`pointer-events-auto absolute ${posClass} rounded-[3px] shadow-md`}
                />
              ))}
          </div>
        );
      })}
    </>
  );
}
