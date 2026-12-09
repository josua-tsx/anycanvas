import { ClipboardCopy, Folder, Ungroup } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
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
  onDeleteSection: (section: CanvasSection) => void;
  onCopySectionHandoff?: (section: CanvasSection) => void;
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
  onSelectSection,
  onStartDrag,
  onStartResize,
  onBeginEdit,
  onChangeDraftTitle,
  onCommitEdit,
  onCancelEdit,
  onDeleteSection,
  onCopySectionHandoff,
}: CanvasSectionsLayerProps) {
  const pillScale = zoom < 0.65 ? Math.min(2.2, 0.65 / Math.max(zoom, 0.1)) : 1;
  const handlePx = Math.max(10, Math.round(12 * invZoom));

  return (
    <>
      {sections.map((section) => {
        const isSelected = selectedSectionId === section.id;
        const count = artboards.filter((a) => isArtboardInSection(a, section)).length;
        return (
          <div
            key={section.id}
            data-section-id={section.id}
            data-testid={`canvas-section-${section.id}`}
            data-selected={isSelected ? 'true' : 'false'}
            style={{
              left: `${section.x}px`,
              top: `${section.y}px`,
              width: `${section.width}px`,
              height: `${section.height}px`,
              borderColor: isSelected ? 'var(--oc-sky-blue)' : 'var(--oc-section-border)',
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

            {/* Floating Top-Left Section Pill Header */}
            <div
              data-testid={`section-pill-${section.id}`}
              onPointerDown={(e) => {
                onSelectSection(section.id);
                onStartDrag(section, e);
              }}
              className="oc-glass-pill pointer-events-auto absolute -top-[18px] left-[18px] h-[34px] pl-3 pr-2 rounded-full inline-flex items-center gap-2 text-[12px] font-semibold cursor-grab active:cursor-grabbing select-none"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-section-border)',
                color: 'var(--oc-text)',
                transform: `scale(${pillScale})`,
                transformOrigin: 'bottom left',
              }}
            >
              <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
              {editingSectionId === section.id ? (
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
                    borderColor: 'var(--oc-accent)',
                    color: 'var(--oc-text)',
                  }}
                />
              ) : (
                <span
                  data-testid={`section-title-${section.id}`}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onBeginEdit(section);
                  }}
                  className="truncate max-w-[180px]"
                >
                  {section.title}
                </span>
              )}
              <span
                className="oc-font-mono tabular-nums text-[10.5px] font-semibold px-2 py-0.5 rounded-full"
                style={{
                  background: 'var(--oc-accent-soft)',
                  color: 'var(--oc-accent)',
                }}
              >
                {count} {count === 1 ? 'screen' : 'screens'}
              </span>
              {onCopySectionHandoff && (
                <button
                  type="button"
                  data-testid={`section-handoff-btn-${section.id}`}
                  aria-label={`Copy Implement Prompt for ${section.title}`}
                  title={`Copy Implement Prompt for ${section.title}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopySectionHandoff(section);
                  }}
                  className="h-6 px-2 rounded-full inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors"
                  style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
                >
                  <ClipboardCopy className="w-3 h-3" />
                  <span>Handoff</span>
                </button>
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
                className="h-6 px-2 rounded-full inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors"
                style={{ background: 'var(--oc-orb)', color: 'var(--oc-text-muted)' }}
              >
                <Ungroup className="w-3 h-3" />
                <span>Ungroup</span>
              </button>
            </div>

            {/* 4 Corner Rounded-Square Resize Handles when selected */}
            {isSelected &&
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
                    border: `${Math.max(2, 2 * invZoom)}px solid var(--oc-brand)`,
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
