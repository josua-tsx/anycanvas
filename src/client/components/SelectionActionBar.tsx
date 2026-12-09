import {
  Check,
  ClipboardCopy,
  Code2,
  Columns2,
  Copy,
  CopyPlus,
  Download,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  Maximize2,
  MoreHorizontal,
  Pencil,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import type { CanvasSection } from '../lib/board-meta.js';

export interface SelectionActionBarProps {
  boardId: string;
  selectedArtboards: Artboard[];
  lockedIds: Set<string>;
  decidedArtboardId?: string | null;
  screenCenterX: number;
  screenTopY: number;
  moreMenuOpen?: boolean;
  onSetMoreMenuOpen?: (open: boolean) => void;
  onInspectArtboard: (artboard: Artboard) => void;
  onOpenSingleView: (artboard: Artboard) => void;
  onToggleDecided?: (artboard: Artboard) => Promise<boolean>;
  onRenameArtboard?: (artboard: Artboard) => void;
  onViewCode?: (artboard: Artboard) => void;
  onDuplicate: (artboards: Artboard[]) => void;
  onToggleLock: (artboardIds: string[]) => void;
  onDownloadPng: (artboard: Artboard) => void;
  onCopyScopedPrompt: (artboards: Artboard[]) => Promise<void> | void;
  onCompare: (artboardIds: string[]) => void;
  onTidyRow: (artboards: Artboard[]) => void;
  onGroupSection: (artboards: Artboard[]) => void;
  sharedSection?: CanvasSection | null;
  onUngroupSection?: (section: CanvasSection) => void;
  onRequestDelete: (artboards: Artboard[]) => void;
}

export function SelectionActionBar({
  boardId,
  selectedArtboards,
  lockedIds,
  decidedArtboardId,
  screenCenterX,
  screenTopY,
  moreMenuOpen = false,
  onSetMoreMenuOpen,
  onInspectArtboard,
  onOpenSingleView,
  onToggleDecided,
  onRenameArtboard,
  onViewCode,
  onDuplicate,
  onToggleLock,
  onDownloadPng,
  onCopyScopedPrompt,
  onCompare,
  onTidyRow,
  onGroupSection,
  sharedSection = null,
  onUngroupSection,
  onRequestDelete,
}: SelectionActionBarProps) {
  const [decidedConfirmed, setDecidedConfirmed] = useState(false);
  const [promptConfirmed, setPromptConfirmed] = useState(false);
  const [copiedHtmlConfirmed, setCopiedHtmlConfirmed] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);
  const decidedTimerRef = useRef<number | null>(null);
  const promptTimerRef = useRef<number | null>(null);
  const htmlTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (decidedTimerRef.current !== null) {
        window.clearTimeout(decidedTimerRef.current);
      }
      if (promptTimerRef.current !== null) {
        window.clearTimeout(promptTimerRef.current);
      }
      if (htmlTimerRef.current !== null) {
        window.clearTimeout(htmlTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!moreMenuOpen || !onSetMoreMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        onSetMoreMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [moreMenuOpen, onSetMoreMenuOpen]);

  if (selectedArtboards.length === 0) {
    return null;
  }

  const single = selectedArtboards.length === 1 ? selectedArtboards[0]! : null;
  const allLocked = selectedArtboards.every((a) => lockedIds.has(a.id));
  const ids = selectedArtboards.map((a) => a.id);
  const clampedTop = Math.max(screenCenterX < window.innerWidth - 620 ? 14 : 64, screenTopY - 50);

  const flashMedallion = (setter: (v: boolean) => void, timerRef: { current: number | null }) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setter(true);
    timerRef.current = window.setTimeout(() => {
      setter(false);
      timerRef.current = null;
    }, 1500);
  };

  const handleDecidedClick = async () => {
    if (!single || !onToggleDecided) {
      return;
    }
    try {
      const persisted = await onToggleDecided(single);
      if (persisted) {
        flashMedallion(setDecidedConfirmed, decidedTimerRef);
      }
    } catch {
      // Never show confirmation medallion on error.
    }
  };

  const handlePromptClick = async () => {
    try {
      await onCopyScopedPrompt(selectedArtboards);
      flashMedallion(setPromptConfirmed, promptTimerRef);
    } catch {
      // Ignore clipboard failures.
    }
  };

  const handleCopyHtml = async () => {
    if (!single) {
      return;
    }
    try {
      await navigator.clipboard.writeText(single.html);
      flashMedallion(setCopiedHtmlConfirmed, htmlTimerRef);
      onSetMoreMenuOpen?.(false);
    } catch {
      // Ignore clipboard failures.
    }
  };

  return (
    <div
      ref={barRef}
      data-testid="selection-action-bar"
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        left: `${screenCenterX}px`,
        top: `${clampedTop}px`,
        transform: 'translateX(-50%)',
      }}
      className="oc-glass-pill fixed z-30 h-10 px-1.5 rounded-full flex items-center gap-0.5 text-xs select-none"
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
          className="h-7 px-2.5 rounded-full inline-flex items-center gap-1 cursor-pointer"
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
          className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer"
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
          onClick={() => void handleDecidedClick()}
          className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          style={{
            color: decidedArtboardId === single.id ? 'var(--oc-success)' : 'var(--oc-text-muted)',
          }}
        >
          <span className="w-4 h-4 inline-flex items-center justify-center shrink-0">
            {decidedConfirmed ? (
              <span
                data-testid="decided-success-medallion"
                className="oc-pop-in w-4 h-4 rounded-full inline-flex items-center justify-center"
                style={{ background: 'var(--oc-success)', color: '#ffffff' }}
              >
                <Check className="w-2.5 h-2.5" />
              </span>
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
          </span>
          <span className="text-[11px]">
            {decidedArtboardId === single.id ? 'Decided' : 'Set as Decided'}
          </span>
        </button>
      )}

      {selectedArtboards.length >= 2 && selectedArtboards.length <= 4 && (
        <button
          type="button"
          title="Compare selected screens"
          onClick={() => onCompare(ids)}
          className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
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
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="text-[11px]">Tidy</span>
          </button>
          <button
            type="button"
            data-testid="selection-group-ungroup-btn"
            title={sharedSection ? `Ungroup "${sharedSection.title}"` : 'Group into a section'}
            onClick={() => {
              if (sharedSection && onUngroupSection) {
                onUngroupSection(sharedSection);
              } else {
                onGroupSection(selectedArtboards);
              }
            }}
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer"
            style={{
              background: sharedSection ? 'var(--oc-accent-soft)' : 'transparent',
              color: sharedSection ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
            }}
          >
            {sharedSection ? (
              <Ungroup className="w-3.5 h-3.5" />
            ) : (
              <FolderPlus className="w-3.5 h-3.5" />
            )}
            <span className="text-[11px]">{sharedSection ? 'Ungroup' : 'Group'}</span>
          </button>
          <a
            href={`/api/boards/${encodeURIComponent(boardId)}/handoff.zip?artboardIds=${encodeURIComponent(ids.join(','))}`}
            download
            title="Export selected handoff (.zip)"
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span className="text-[11px]">Zip</span>
          </a>
        </>
      )}

      <button
        type="button"
        data-testid="selection-prompt-btn"
        title="Copy agent feedback prompt for selected screen(s)"
        onClick={() => void handlePromptClick()}
        className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
        style={{ color: 'var(--oc-text)' }}
      >
        <span className="w-4 h-4 inline-flex items-center justify-center shrink-0">
          {promptConfirmed ? (
            <span
              data-testid="prompt-success-medallion"
              className="oc-pop-in w-4 h-4 rounded-full inline-flex items-center justify-center"
              style={{ background: 'var(--oc-success)', color: '#ffffff' }}
            >
              <Check className="w-2.5 h-2.5" />
            </span>
          ) : (
            <ClipboardCopy className="w-3.5 h-3.5" />
          )}
        </span>
        <span className="text-[11px]">Prompt</span>
      </button>

      {/* More Actions ("⋯") Frosted Popover */}
      <div className="relative">
        <button
          type="button"
          data-testid="selection-more-btn"
          aria-label="More screen actions"
          aria-expanded={moreMenuOpen}
          onClick={() => onSetMoreMenuOpen?.(!moreMenuOpen)}
          className={`w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors ${
            moreMenuOpen ? 'oc-sky-cta' : ''
          }`}
          style={
            moreMenuOpen
              ? undefined
              : {
                  background: 'transparent',
                  color: 'var(--oc-text-muted)',
                }
          }
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>

        {moreMenuOpen && (
          <div
            data-testid="selection-more-menu"
            className="oc-glass-panel oc-pop-in absolute right-0 top-10 w-60 rounded-[22px] p-1.5 z-50 flex flex-col gap-0.5"
            style={{ color: 'var(--oc-text)' }}
          >
            {single && (
              <>
                {onRenameArtboard && (
                  <button
                    type="button"
                    data-testid="more-action-rename"
                    onClick={() => {
                      onSetMoreMenuOpen?.(false);
                      onRenameArtboard(single);
                    }}
                    className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center gap-2 cursor-pointer"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Rename</span>
                  </button>
                )}
                {onViewCode && (
                  <button
                    type="button"
                    data-testid="more-action-view-code"
                    onClick={() => {
                      onSetMoreMenuOpen?.(false);
                      onViewCode(single);
                    }}
                    className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center justify-between cursor-pointer"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <span className="flex items-center gap-2">
                      <Code2 className="w-3.5 h-3.5" />
                      <span>View Code</span>
                    </span>
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      ⇧C
                    </kbd>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="more-action-copy-html"
                  onClick={() => void handleCopyHtml()}
                  className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center gap-2 cursor-pointer"
                  style={{ color: 'var(--oc-text)' }}
                >
                  {copiedHtmlConfirmed ? (
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy HTML</span>
                </button>
                <a
                  href={`/api/artboards/${encodeURIComponent(single.id)}/export.html`}
                  download
                  onClick={() => onSetMoreMenuOpen?.(false)}
                  className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center gap-2 cursor-pointer"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download HTML</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    onSetMoreMenuOpen?.(false);
                    onDownloadPng(single);
                  }}
                  className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center gap-2 cursor-pointer"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Download PNG</span>
                </button>
                <div className="my-0.5 h-px" style={{ background: 'var(--oc-border)' }} />
              </>
            )}

            <button
              type="button"
              onClick={() => {
                onSetMoreMenuOpen?.(false);
                onDuplicate(selectedArtboards);
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center justify-between cursor-pointer"
              style={{ color: 'var(--oc-text)' }}
            >
              <span className="flex items-center gap-2">
                <CopyPlus className="w-3.5 h-3.5" />
                <span>Duplicate</span>
              </span>
              <kbd className="oc-font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                ⌘D
              </kbd>
            </button>

            <button
              type="button"
              aria-label={allLocked ? 'Unlock selection' : 'Lock selection'}
              onClick={() => {
                onSetMoreMenuOpen?.(false);
                onToggleLock(ids);
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center justify-between cursor-pointer"
              style={{ color: allLocked ? 'var(--oc-brand)' : 'var(--oc-text)' }}
            >
              <span className="flex items-center gap-2">
                {allLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>{allLocked ? 'Unlock' : 'Lock'}</span>
              </span>
              <kbd className="oc-font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                ⌘L
              </kbd>
            </button>

            <button
              type="button"
              aria-label="Delete selected"
              onClick={() => {
                onSetMoreMenuOpen?.(false);
                onRequestDelete(selectedArtboards);
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center justify-between cursor-pointer"
              style={{ color: 'var(--oc-danger)' }}
            >
              <span className="flex items-center gap-2">
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </span>
              <kbd className="oc-font-mono text-[10px]" style={{ color: 'var(--oc-danger)' }}>
                ⌫
              </kbd>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
