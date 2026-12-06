import { X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { CanvasSection } from '../lib/board-meta.js';

export interface CanvasSectionsLayerProps {
  sections: CanvasSection[];
  zoom: number;
  invZoom: number;
  editingSectionId: string | null;
  sectionDraftTitle: string;
  onStartDrag: (section: CanvasSection, e: ReactPointerEvent<HTMLDivElement>) => void;
  onBeginEdit: (section: CanvasSection) => void;
  onChangeDraftTitle: (value: string) => void;
  onCommitEdit: (section: CanvasSection) => void;
  onCancelEdit: () => void;
  onDeleteSection: (section: CanvasSection) => void;
}

export function CanvasSectionsLayer({
  sections,
  zoom,
  invZoom,
  editingSectionId,
  sectionDraftTitle,
  onStartDrag,
  onBeginEdit,
  onChangeDraftTitle,
  onCommitEdit,
  onCancelEdit,
  onDeleteSection,
}: CanvasSectionsLayerProps) {
  return (
    <>
      {sections.map((section) => (
        <div
          key={section.id}
          data-section-id={section.id}
          data-testid={`canvas-section-${section.id}`}
          style={{
            left: `${section.x}px`,
            top: `${section.y}px`,
            width: `${section.width}px`,
            height: `${section.height}px`,
            borderColor: section.color,
            background: `${section.color}10`,
            borderWidth: `${Math.max(1, invZoom)}px`,
          }}
          className="group/sec absolute rounded-2xl border pointer-events-none"
        >
          <div
            onPointerDown={(e) => onStartDrag(section, e)}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-tl-xl rounded-br-lg text-xs font-medium cursor-grab active:cursor-grabbing"
            style={{
              background: `${section.color}28`,
              color: 'var(--oc-ink)',
              transform: `scale(${zoom < 0.65 ? Math.min(2.2, 0.65 / Math.max(zoom, 0.1)) : 1})`,
              transformOrigin: 'top left',
            }}
          >
            {editingSectionId === section.id ? (
              <input
                type="text"
                autoFocus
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
                className="bg-black/40 border border-white/20 rounded px-1 text-xs focus:outline-none"
              />
            ) : (
              <span
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onBeginEdit(section);
                }}
              >
                {section.title}
              </span>
            )}
            <button
              type="button"
              aria-label={`Delete section ${section.title}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onDeleteSection(section)}
              className="opacity-0 group-hover/sec:opacity-100 p-0.5 rounded hover:bg-black/30 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      ))}
    </>
  );
}
