import {
  ClipboardCopy,
  Columns2,
  CopyPlus,
  Download,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  Maximize2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { Artboard } from '../../shared/types.js';

export interface SelectionActionBarProps {
  boardId: string;
  selectedArtboards: Artboard[];
  lockedIds: Set<string>;
  decidedArtboardId?: string | null;
  screenCenterX: number;
  screenTopY: number;
  onInspectArtboard: (artboard: Artboard) => void;
  onOpenSingleView: (artboard: Artboard) => void;
  onToggleDecided?: (artboard: Artboard) => void;
  onDuplicate: (artboards: Artboard[]) => void;
  onToggleLock: (artboardIds: string[]) => void;
  onDownloadPng: (artboard: Artboard) => void;
  onCopyScopedPrompt: (artboards: Artboard[]) => void;
  onCompare: (leftId: string, rightId: string) => void;
  onTidyRow: (artboards: Artboard[]) => void;
  onGroupSection: (artboards: Artboard[]) => void;
  onRequestDelete: (artboards: Artboard[]) => void;
}

export function SelectionActionBar({
  boardId,
  selectedArtboards,
  lockedIds,
  decidedArtboardId,
  screenCenterX,
  screenTopY,
  onInspectArtboard,
  onOpenSingleView,
  onToggleDecided,
  onDuplicate,
  onToggleLock,
  onDownloadPng,
  onCopyScopedPrompt,
  onCompare,
  onTidyRow,
  onGroupSection,
  onRequestDelete,
}: SelectionActionBarProps) {
  if (selectedArtboards.length === 0) {
    return null;
  }

  const single = selectedArtboards.length === 1 ? selectedArtboards[0]! : null;
  const allLocked = selectedArtboards.every((a) => lockedIds.has(a.id));
  const ids = selectedArtboards.map((a) => a.id);
  const clampedTop = Math.max(12, screenTopY - 50);

  return (
    <div
      data-testid="selection-action-bar"
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        left: `${screenCenterX}px`,
        top: `${clampedTop}px`,
        transform: 'translateX(-50%)',
      }}
      className="oc-dock fixed z-30 h-9 px-1.5 flex items-center gap-0.5 text-xs select-none"
    >
      {selectedArtboards.length > 1 && (
        <span
          className="px-2 text-[11px] font-medium shrink-0"
          style={{ color: 'var(--oc-accent)' }}
        >
          {selectedArtboards.length} selected
        </span>
      )}

      {single && (
        <button
          type="button"
          data-testid="selection-inspect-btn"
          title="Inspect Artboard (Tweaks / Versions / Audit)"
          aria-label="Inspect Artboard"
          onClick={() => onInspectArtboard(single)}
          className="h-7 px-2 rounded-md inline-flex items-center gap-1 cursor-pointer"
          style={{
            background: 'var(--oc-surface-2)',
            color: 'var(--oc-text)',
          }}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="text-[11px] font-medium">Inspect</span>
        </button>
      )}

      {single && (
        <button
          type="button"
          title="Single View"
          aria-label="Selection Single View"
          onClick={() => onOpenSingleView(single)}
          className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span className="text-[11px]">View</span>
        </button>
      )}

      {single && onToggleDecided && (
        <button
          type="button"
          data-testid="set-decided-artboard-btn"
          title={
            decidedArtboardId === single.id
              ? 'Clear Decided status'
              : 'Set as canonical Decided artboard'
          }
          onClick={() => onToggleDecided(single)}
          className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
          style={{
            color: decidedArtboardId === single.id ? 'var(--oc-success)' : 'var(--oc-text-muted)',
          }}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="text-[11px]">
            {decidedArtboardId === single.id ? 'Decided' : 'Set as Decided'}
          </span>
        </button>
      )}

      {selectedArtboards.length === 2 && (
        <button
          type="button"
          title="Compare selected screens"
          onClick={() => onCompare(selectedArtboards[0]!.id, selectedArtboards[1]!.id)}
          className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
          style={{ color: 'var(--oc-dock-mute)' }}
        >
          <Columns2 className="w-3.5 h-3.5" />
          <span className="text-[11px]">Compare</span>
        </button>
      )}

      {selectedArtboards.length > 1 && (
        <>
          <button
            type="button"
            title="Align and space evenly in a row"
            onClick={() => onTidyRow(selectedArtboards)}
            className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="text-[11px]">Tidy</span>
          </button>
          <button
            type="button"
            title="Group into a section"
            onClick={() => onGroupSection(selectedArtboards)}
            className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span className="text-[11px]">Group</span>
          </button>
        </>
      )}

      <button
        type="button"
        title="Duplicate (⌘D)"
        onClick={() => onDuplicate(selectedArtboards)}
        className="h-7 px-1.5 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
        style={{ color: 'var(--oc-dock-mute)' }}
      >
        <CopyPlus className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        title={allLocked ? 'Unlock (⌘L)' : 'Lock (⌘L)'}
        aria-label={allLocked ? 'Unlock selection' : 'Lock selection'}
        onClick={() => onToggleLock(ids)}
        className="h-7 px-1.5 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
        style={{ color: allLocked ? 'var(--oc-brand)' : 'var(--oc-dock-mute)' }}
      >
        {allLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
      </button>

      {single ? (
        <>
          <a
            href={`/api/artboards/${encodeURIComponent(single.id)}/export.html`}
            download
            title="Download HTML"
            className="h-7 px-1.5 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <Download className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            title="Download PNG"
            onClick={() => onDownloadPng(single)}
            className="h-7 px-1.5 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <ImageIcon className="w-3.5 h-3.5" />
          </button>
        </>
      ) : (
        <a
          href={`/api/boards/${encodeURIComponent(boardId)}/handoff.zip?artboardIds=${encodeURIComponent(ids.join(','))}`}
          download
          title="Export selected handoff (.zip)"
          className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
          style={{ color: 'var(--oc-dock-mute)' }}
        >
          <Download className="w-3.5 h-3.5" />
          <span className="text-[11px]">Zip</span>
        </a>
      )}

      <button
        type="button"
        title="Copy agent feedback prompt for selected screen(s)"
        onClick={() => onCopyScopedPrompt(selectedArtboards)}
        className="h-7 px-2 rounded-md inline-flex items-center gap-1 hover:bg-white/10 cursor-pointer"
        style={{ color: 'var(--oc-cream)' }}
      >
        <ClipboardCopy className="w-3.5 h-3.5" />
        <span className="text-[11px]">Prompt</span>
      </button>

      <button
        type="button"
        title="Delete selected"
        aria-label="Delete selected"
        onClick={() => onRequestDelete(selectedArtboards)}
        className="h-7 px-1.5 rounded-md inline-flex items-center gap-1 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
        style={{ color: 'var(--oc-text-muted)' }}
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
