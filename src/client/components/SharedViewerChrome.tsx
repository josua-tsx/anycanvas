import { MessageSquare, Minus, Moon, Plus, Sun } from 'lucide-react';
import type { RefObject } from 'react';
import type { BoardPage } from '../../shared/types.js';
import type { ResolvedUiTheme } from '../lib/ui-prefs.js';
import { CloudEmblem } from './CloudEmblem.js';

export interface SharedViewerChromeProps {
  boardName: string;
  pages: BoardPage[];
  activePageId: string | null;
  onSelectPage: (pageId: string) => void;
  isAppMode: boolean;
  canViewCanvas: boolean;
  hasArtboards: boolean;
  onSelectMode: (mode: 'canvas' | 'app') => void;
  theme: ResolvedUiTheme;
  onToggleTheme: () => void;
  allowComments: boolean;
  commentMode: boolean;
  onToggleCommentMode: () => void;
  openCommentCount: number;
  commentsOpen: boolean;
  onToggleCommentsDrawer: () => void;
  zoom: number;
  zoomPercentRef: RefObject<HTMLSpanElement | null>;
  onZoomIn: () => void;
  onZoomOut: () => void;
}

export function SharedViewerChrome({
  boardName,
  pages,
  activePageId,
  onSelectPage,
  isAppMode,
  canViewCanvas,
  hasArtboards,
  onSelectMode,
  theme,
  onToggleTheme,
  allowComments,
  commentMode,
  onToggleCommentMode,
  openCommentCount,
  commentsOpen,
  onToggleCommentsDrawer,
  zoom,
  zoomPercentRef,
  onZoomIn,
  onZoomOut,
}: SharedViewerChromeProps) {
  const showPagePicker = !isAppMode && pages.length > 1;

  return (
    <>
      {/* Top-left floating island: Emblem + board name + page picker */}
      <div
        data-testid="shared-viewer-topbar"
        className="oc-glass-pill fixed top-3 left-3 sm:top-4 sm:left-4 z-40 h-10 px-2.5 sm:px-3 rounded-full flex items-center gap-2 max-w-[calc(100vw-24px)] sm:max-w-[44vw] min-w-0"
        style={{ color: 'var(--oc-text)' }}
      >
        <CloudEmblem variant="tile" size={22} />
        <span className="hidden sm:inline text-[13px] font-semibold truncate">{boardName}</span>
        {showPagePicker && (
          <>
            <span
              aria-hidden="true"
              className="hidden sm:inline-block w-px h-4 shrink-0"
              style={{ background: 'var(--oc-border)' }}
            />
            <select
              data-testid="shared-page-picker"
              aria-label="Select page"
              value={activePageId ?? pages[0]?.id ?? ''}
              onChange={(e) => onSelectPage(e.target.value)}
              className="h-7 px-2 rounded-full text-[12px] font-medium cursor-pointer outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)] max-w-[140px] truncate"
              style={{
                background: 'var(--oc-surface-2)',
                color: 'var(--oc-text)',
                border: '1px solid var(--oc-border)',
              }}
            >
              {pages.map((page) => (
                <option key={page.id} value={page.id}>
                  {page.name}
                </option>
              ))}
            </select>
          </>
        )}
      </div>

      {/* Top-right floating island: mode switch (when allowed) + theme + comments */}
      <div
        data-testid="shared-viewer-actions"
        className="oc-glass-pill fixed top-3 right-3 sm:top-4 sm:right-4 z-40 h-10 px-1.5 rounded-full flex items-center gap-1 max-w-[calc(100vw-68px)]"
        style={{ color: 'var(--oc-text)' }}
      >
        {canViewCanvas && (
          <div
            role="group"
            aria-label="Shared view mode"
            className="inline-flex items-center gap-0.5 p-0.5 rounded-full shrink-0"
            style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
          >
            <button
              type="button"
              data-testid="shared-mode-canvas-btn"
              aria-pressed={!isAppMode}
              onClick={() => onSelectMode('canvas')}
              className="h-7 px-2.5 sm:px-3 rounded-full text-[11.5px] sm:text-[12px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
              style={{
                background: !isAppMode ? 'var(--oc-surface)' : 'transparent',
                color: !isAppMode ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              Canvas
            </button>
            <button
              type="button"
              data-testid="shared-mode-prototype-btn"
              aria-pressed={isAppMode}
              disabled={!hasArtboards}
              onClick={() => onSelectMode('app')}
              className="h-7 px-2.5 sm:px-3 rounded-full text-[11.5px] sm:text-[12px] font-semibold cursor-pointer transition-colors disabled:opacity-40 whitespace-nowrap"
              style={{
                background: isAppMode ? 'var(--oc-surface)' : 'transparent',
                color: isAppMode ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              Prototype
            </button>
          </div>
        )}

        <button
          type="button"
          data-testid="shared-theme-toggle-btn"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={onToggleTheme}
          className="oc-icon-orb !w-7 !h-7 shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        {allowComments && (
          <>
            <button
              type="button"
              data-testid="shared-comment-mode-btn"
              aria-pressed={commentMode}
              onClick={onToggleCommentMode}
              className="h-7 px-2.5 rounded-full text-[11.5px] sm:text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors whitespace-nowrap"
              style={{
                background: commentMode ? 'var(--oc-brand)' : 'var(--oc-surface-2)',
                color: commentMode ? '#ffffff' : 'var(--oc-text)',
                border: `1px solid ${commentMode ? 'var(--oc-brand)' : 'var(--oc-border)'}`,
              }}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{commentMode ? 'Commenting' : 'Comment'}</span>
            </button>
            <button
              type="button"
              data-testid="shared-comments-toggle-btn"
              aria-pressed={commentsOpen}
              onClick={onToggleCommentsDrawer}
              className="h-7 px-2.5 rounded-full text-[11.5px] sm:text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors whitespace-nowrap tabular-nums"
              style={{
                background: commentsOpen ? 'var(--oc-accent-soft)' : 'var(--oc-surface-2)',
                color: commentsOpen ? 'var(--oc-accent)' : 'var(--oc-text)',
                border: '1px solid var(--oc-border)',
              }}
            >
              <span className="hidden sm:inline">Comments</span>
              <span className="font-mono text-[11px]">({openCommentCount})</span>
            </button>
          </>
        )}
      </div>

      {/* Bottom-right floating zoom pill (Canvas mode only) */}
      {!isAppMode && (
        <div
          data-testid="shared-zoom-pill"
          className="oc-glass-pill fixed bottom-4 right-4 z-40 h-9 px-1.5 rounded-full inline-flex items-center gap-1 select-none"
          style={{ color: 'var(--oc-text)' }}
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={onZoomOut}
            className="oc-icon-orb !w-7 !h-7"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span
            ref={zoomPercentRef}
            data-testid="shared-zoom-percent"
            className="text-[11px] font-mono tabular-nums w-11 text-center"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={onZoomIn}
            className="oc-icon-orb !w-7 !h-7"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      )}
    </>
  );
}
