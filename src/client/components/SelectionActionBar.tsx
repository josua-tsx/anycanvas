import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Copy,
  CopyPlus,
  Download,
  FolderPlus,
  FoldVertical,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  Maximize2,
  MoreHorizontal,
  Package,
  Pencil,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UnfoldVertical,
  Ungroup,
  Unlock,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import { getArtboardHeightToggle } from '../lib/artboard-height.js';
import type { CanvasSection } from '../lib/board-meta.js';

export interface SelectionActionBarProps {
  selectedArtboards: Artboard[];
  lockedIds: Set<string>;
  screenCenterX: number;
  screenTopY: number;
  screenBottomY?: number;
  moreMenuOpen?: boolean;
  onSetMoreMenuOpen?: (open: boolean) => void;
  onInspectArtboard: (artboard: Artboard) => void;
  onOpenSingleView: (artboard: Artboard) => void;
  onEnterEditText?: (artboard: Artboard) => void;
  onToggleDecided?: (artboard: Artboard) => Promise<boolean>;
  onRenameArtboard?: (artboard: Artboard) => void;
  onViewCode?: (artboard: Artboard) => void;
  onDuplicate: (artboards: Artboard[]) => void;
  onToggleLock: (artboardIds: string[]) => void;
  onDownloadPng: (artboard: Artboard) => void;
  onOpenHandoff: (artboards: Artboard[]) => void;
  onCompare: (artboardIds: string[]) => void;
  onTidyRow: (artboards: Artboard[]) => void;
  onGroupSection: (artboards: Artboard[]) => void;
  sharedSection?: CanvasSection | null;
  onUngroupSection?: (section: CanvasSection) => void;
  onRequestDelete: (artboards: Artboard[]) => void;
  contentHeightsByArtboard?: Record<string, number>;
  onToggleArtboardHeight?: (
    artboard: Artboard,
    targetHeight: number,
    action: 'expand' | 'clip',
  ) => void | Promise<void>;
  readOnly?: boolean;
}

export function SelectionActionBar({
  selectedArtboards,
  lockedIds,
  screenCenterX,
  screenTopY,
  screenBottomY,
  moreMenuOpen = false,
  onSetMoreMenuOpen,
  onInspectArtboard,
  onOpenSingleView,
  onEnterEditText,
  onToggleDecided,
  onRenameArtboard,
  onViewCode,
  onDuplicate,
  onToggleLock,
  onDownloadPng,
  onOpenHandoff,
  onCompare,
  onTidyRow,
  onGroupSection,
  sharedSection = null,
  onUngroupSection,
  onRequestDelete,
  contentHeightsByArtboard,
  onToggleArtboardHeight,
  readOnly = false,
}: SelectionActionBarProps) {
  const [decidedConfirmed, setDecidedConfirmed] = useState(false);
  const [copiedHtmlConfirmed, setCopiedHtmlConfirmed] = useState(false);
  const morePresence = useAnimatedPresence(moreMenuOpen, 140);
  const barRef = useRef<HTMLDivElement | null>(null);
  const decidedTimerRef = useRef<number | null>(null);
  const htmlTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (decidedTimerRef.current !== null) {
        window.clearTimeout(decidedTimerRef.current);
      }
      if (htmlTimerRef.current !== null) {
        window.clearTimeout(htmlTimerRef.current);
      }
    };
  }, []);

  if (selectedArtboards.length === 0) {
    return null;
  }

  const single = selectedArtboards.length === 1 ? selectedArtboards[0]! : null;
  const allLocked = selectedArtboards.every((a) => lockedIds.has(a.id));
  const heightToggle =
    single && !readOnly && !lockedIds.has(single.id) && onToggleArtboardHeight
      ? getArtboardHeightToggle(single, contentHeightsByArtboard?.[single.id])
      : null;
  const ids = selectedArtboards.map((a) => a.id);
  const clampedTop = Math.max(screenCenterX < window.innerWidth - 620 ? 14 : 64, screenTopY - 50);
  const clampedBottomTop =
    screenBottomY !== undefined
      ? Math.max(clampedTop + 48, Math.min(window.innerHeight - 86, screenBottomY + 8))
      : null;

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
    <>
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
        {!readOnly && selectedArtboards.length > 1 && (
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
            data-testid="selection-view-btn"
            title="Single View"
            aria-label="Selection Single View"
            onClick={() => onOpenSingleView(single)}
            className="h-7 px-2.5 rounded-full inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--oc-active)]"
            style={{ color: 'var(--oc-text)' }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="text-[11px] font-medium">View</span>
          </button>
        )}

        {single && (
          <button
            type="button"
            data-testid="selection-inspect-btn"
            title="Inspect Artboard (Tweaks / Code / Audit)"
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

        {!readOnly && single && onEnterEditText && (
          <button
            type="button"
            data-testid="selection-edit-text-btn"
            title="Edit text inside screen"
            onClick={() => onEnterEditText(single)}
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--oc-active)] whitespace-nowrap"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Pencil className="w-3.5 h-3.5" />
            <span className="text-[11px]">Edit text</span>
          </button>
        )}

        {!readOnly && single && onToggleDecided && (
          <button
            type="button"
            data-testid="set-decided-artboard-btn"
            title={
              single.status === 'decided'
                ? 'Clear Decided status'
                : 'Set as canonical Decided artboard'
            }
            onClick={() => void handleDecidedClick()}
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            style={{
              color: single.status === 'decided' ? 'var(--oc-success)' : 'var(--oc-text-muted)',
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
            <span className="text-[11px]">Decide</span>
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

        {!readOnly && selectedArtboards.length > 1 && (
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
              <span className="text-[11px]">{sharedSection ? 'Ungroup' : 'Group in Section'}</span>
            </button>
          </>
        )}

        {selectedArtboards.length > 1 && (
          <button
            type="button"
            data-testid="selection-handoff-btn"
            title="Copy scoped Handoff prompt"
            onClick={() => onOpenHandoff(selectedArtboards)}
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--oc-text)' }}
          >
            <Package className="w-3.5 h-3.5" />
            <span className="text-[11px]">Handoff</span>
          </button>
        )}

        {/* More Actions ("⋯") Frosted Popover */}
        <div className="relative" data-floating-menu="screen-actions">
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

          {morePresence.mounted && (
            <div
              data-testid="selection-more-menu"
              data-state={morePresence.state}
              data-origin="top-right"
              className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade absolute right-0 top-10 w-60 rounded-[22px] p-1.5 z-50 flex flex-col gap-0.5"
              style={{ color: 'var(--oc-text)' }}
            >
              {single && (
                <>
                  <button
                    type="button"
                    data-testid="more-action-handoff"
                    onClick={() => {
                      onSetMoreMenuOpen?.(false);
                      onOpenHandoff(selectedArtboards);
                    }}
                    className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center gap-2 cursor-pointer"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Handoff</span>
                  </button>
                  {heightToggle && onToggleArtboardHeight && (
                    <button
                      type="button"
                      data-testid="more-action-height-toggle"
                      onClick={() => {
                        onSetMoreMenuOpen?.(false);
                        void onToggleArtboardHeight(
                          single,
                          heightToggle.targetHeight,
                          heightToggle.action,
                        );
                      }}
                      className="h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center justify-between cursor-pointer"
                      style={{ color: 'var(--oc-text)' }}
                    >
                      <span className="flex items-center gap-2">
                        {heightToggle.action === 'expand' ? (
                          <UnfoldVertical className="w-3.5 h-3.5" />
                        ) : (
                          <FoldVertical className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {heightToggle.action === 'expand' ? 'Expand height' : 'Clip to viewport'}
                        </span>
                      </span>
                      <span
                        className="oc-font-mono text-[10px]"
                        style={{ color: 'var(--oc-text-subtle)' }}
                      >
                        {heightToggle.targetHeight}px
                      </span>
                    </button>
                  )}
                  {!readOnly && onRenameArtboard && (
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

              {!readOnly && (
                <>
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
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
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
                      {allLocked ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                      <span>{allLocked ? 'Unlock' : 'Lock'}</span>
                    </span>
                    <kbd
                      className="oc-font-mono text-[10px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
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
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Quiet bottom-center chevron tab that morphs open on hover/focus */}
      {single && heightToggle && onToggleArtboardHeight && clampedBottomTop !== null && (
        <button
          type="button"
          data-testid="selection-height-toggle-btn"
          aria-label={
            heightToggle.action === 'expand'
              ? 'Expand height'
              : `Clip to ${heightToggle.targetHeight}px`
          }
          title={
            heightToggle.action === 'expand'
              ? `Expand artboard height to ${heightToggle.targetHeight}px`
              : `Clip artboard height to viewport (${heightToggle.targetHeight}px)`
          }
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() =>
            void onToggleArtboardHeight(single, heightToggle.targetHeight, heightToggle.action)
          }
          style={{
            left: `${screenCenterX}px`,
            top: `${clampedBottomTop}px`,
            transform: 'translateX(-50%)',
            color: 'var(--oc-text-muted)',
          }}
          className="group oc-glass-pill fixed z-30 h-6 px-2.5 rounded-full inline-flex items-center justify-center text-[11px] font-medium cursor-pointer select-none whitespace-nowrap opacity-60 hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--oc-text)] transition-all duration-150"
        >
          {heightToggle.action === 'expand' ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="max-w-0 opacity-0 overflow-hidden group-hover:max-w-[120px] group-hover:opacity-100 group-hover:ml-1 group-focus-visible:max-w-[120px] group-focus-visible:opacity-100 group-focus-visible:ml-1 transition-all duration-150">
            {heightToggle.action === 'expand'
              ? 'Expand height'
              : `Clip to ${heightToggle.targetHeight}px`}
          </span>
        </button>
      )}
    </>
  );
}
