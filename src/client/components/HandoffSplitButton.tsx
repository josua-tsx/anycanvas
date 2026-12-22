import { Box, ChevronDown, ClipboardCopy, Download, MessageSquare } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artboard, Board } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { SidebarPagesControl } from '../hooks/useBoardPages.js';
import type { HandoffScopeOverride, ResolvedHandoffData } from '../hooks/useHandoffWorkspace.js';
import type { CanvasSection } from '../lib/board-meta.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';
import { type HandoffScopeMode, resolveInitialHandoffScope } from '../lib/handoff-prompt-extras.js';

export interface HandoffSplitButtonProps {
  board: Board | null;
  artboards: readonly Artboard[];
  sections: readonly CanvasSection[];
  selectedArtboardIds: readonly string[];
  canvasSelectedSectionId: string | null;
  pagesControl?: Pick<SidebarPagesControl, 'pages' | 'activePageId'>;
  resolveHandoffData: (override?: HandoffScopeOverride) => ResolvedHandoffData | null;
  showToast: (text: string) => void;
  activeFloatingMenu?: ActiveFloatingMenu;
  onSetActiveFloatingMenu?: (menu: ActiveFloatingMenu) => void;
}

export function HandoffSplitButton({
  board,
  artboards,
  sections,
  selectedArtboardIds,
  canvasSelectedSectionId,
  pagesControl,
  resolveHandoffData,
  showToast,
  activeFloatingMenu,
  onSetActiveFloatingMenu,
}: HandoffSplitButtonProps) {
  const isControlled = activeFloatingMenu !== undefined && onSetActiveFloatingMenu !== undefined;
  const [localOpen, setLocalOpen] = useState(false);
  const open = isControlled ? activeFloatingMenu === 'topbar-handoff' : localOpen;
  const menuPresence = useAnimatedPresence(open, 140);

  const setOpen = (next: boolean) => {
    if (isControlled) {
      onSetActiveFloatingMenu(next ? 'topbar-handoff' : 'none');
    } else {
      setLocalOpen(next);
    }
  };

  const [scope, setScope] = useState<HandoffScopeMode>('board');
  const [sectionId, setSectionId] = useState<string>(canvasSelectedSectionId ?? '');
  const [fallbackPromptText, setFallbackPromptText] = useState<string | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) {
      setFallbackPromptText(null);
    }
  }, [open]);

  useEffect(() => {
    if (fallbackPromptText !== null && open) {
      window.requestAnimationFrame(() => {
        fallbackRef.current?.focus();
        fallbackRef.current?.select();
      });
    }
  }, [fallbackPromptText, open]);

  const activePageId = pagesControl?.activePageId ?? null;
  const hasMultiplePages = (pagesControl?.pages.length ?? 0) > 1 && activePageId !== null;
  const activePageName = hasMultiplePages
    ? (pagesControl?.pages.find((p) => p.id === activePageId)?.name ?? 'Current Page')
    : null;
  const scopeColumnCount = 2 + (hasMultiplePages ? 1 : 0) + (sections.length > 0 ? 1 : 0);

  const resolvedData = useMemo(
    () =>
      resolveHandoffData({
        scope,
        sectionId: scope === 'section' ? sectionId || null : null,
        pageId: scope === 'page' ? activePageId : null,
      }),
    [activePageId, resolveHandoffData, scope, sectionId],
  );

  const isBoardEmpty = !board || artboards.length === 0;
  const isScopeEmpty =
    !resolvedData ||
    resolvedData.scoped.isEmpty ||
    resolvedData.scoped.targetArtboards.length === 0;

  const implementCountLabel = useMemo(() => {
    if (!resolvedData || resolvedData.scoped.isEmpty) return null;
    const targets = resolvedData.scoped.targetArtboards;
    const decidedCount = targets.filter((a) => a.status === 'decided').length;
    if (decidedCount > 0 && decidedCount === targets.length) {
      return `${decidedCount} decided`;
    }
    return `${targets.length} ${targets.length === 1 ? 'screen' : 'screens'}`;
  }, [resolvedData]);

  const initScopeFromCanvas = () => {
    const nextSectionId = canvasSelectedSectionId ?? sections[0]?.id ?? '';
    const nextScope = resolveInitialHandoffScope({
      selectedArtboardIds,
      selectedSectionId: canvasSelectedSectionId,
      sections,
    });
    setSectionId(nextSectionId);
    setScope(nextScope);
    return { nextScope, nextSectionId };
  };

  const handlePrimaryClick = async () => {
    if (isBoardEmpty) return;
    const { nextScope, nextSectionId } = initScopeFromCanvas();
    const fresh = resolveHandoffData({
      scope: nextScope,
      sectionId: nextScope === 'section' ? nextSectionId || null : null,
    });
    if (!fresh || fresh.scoped.isEmpty || !fresh.scoped.prompt) {
      setFallbackPromptText(null);
      setOpen(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(fresh.scoped.prompt);
      showToast(fresh.scoped.toastText || 'Copied Implement prompt');
      if (open) setOpen(false);
    } catch {
      setFallbackPromptText(fresh.scoped.prompt);
      setOpen(true);
    }
  };

  const handleToggleDropdown = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setFallbackPromptText(null);
    initScopeFromCanvas();
    setOpen(true);
  };

  const handleCopyPrompt = async (kind: 'implement' | 'feedback') => {
    if (!resolvedData || isScopeEmpty) return;
    const text = kind === 'feedback' ? resolvedData.feedbackPrompt : resolvedData.scoped.prompt;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const toastMsg =
        kind === 'feedback'
          ? `Copied Feedback prompt (${resolvedData.openCommentCount} open)`
          : resolvedData.scoped.toastText || 'Copied Implement prompt';
      showToast(toastMsg);
      setFallbackPromptText(null);
      setOpen(false);
    } catch {
      setFallbackPromptText(text);
    }
  };

  return (
    <div data-floating-menu="topbar-handoff" className="relative flex items-center">
      <div
        className="inline-flex items-center rounded-full overflow-hidden border transition-colors"
        style={{
          background: 'var(--oc-soft)',
          borderColor: 'color-mix(in srgb, var(--oc-sky-blue) 28%, transparent)',
        }}
      >
        <button
          type="button"
          data-testid="handoff-primary-cta"
          disabled={isBoardEmpty}
          onClick={() => void handlePrimaryClick()}
          className="oc-tactile h-8 pl-3 pr-2.5 text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-[color-mix(in_srgb,var(--oc-sky-blue)_14%,transparent)] disabled:opacity-45 disabled:cursor-not-allowed"
          style={{ color: 'var(--oc-accent)' }}
          title="Copy Implement prompt"
        >
          <Box className="w-3.5 h-3.5 shrink-0" />
          <span>Handoff</span>
        </button>
        <span
          aria-hidden="true"
          className="w-px h-4 self-center"
          style={{ background: 'color-mix(in srgb, var(--oc-sky-blue) 28%, transparent)' }}
        />
        <button
          type="button"
          data-testid="handoff-dropdown-trigger"
          aria-label="Handoff options"
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={handleToggleDropdown}
          className="oc-tactile h-8 pl-2 pr-2.5 inline-flex items-center justify-center cursor-pointer hover:bg-[color-mix(in_srgb,var(--oc-sky-blue)_14%,transparent)]"
          style={{ color: 'var(--oc-accent)' }}
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {menuPresence.mounted && (
        <div
          data-testid="handoff-dropdown-menu"
          data-state={menuPresence.state}
          data-origin="top-right"
          role="menu"
          aria-label="Handoff options"
          className="oc-glass-panel oc-popover-surface oc-menu-frosted absolute right-0 top-10 w-[316px] max-w-[calc(100vw-24px)] rounded-2xl p-2 z-50 flex flex-col gap-2"
          style={{ color: 'var(--oc-text)' }}
        >
          {/* Inline scope selector */}
          <div className="px-1 pt-0.5 flex flex-col gap-1.5">
            <div
              className="grid gap-1 p-1 rounded-xl"
              style={{
                gridTemplateColumns: `repeat(${scopeColumnCount}, minmax(0, 1fr))`,
                background: 'var(--oc-seg-track)',
              }}
            >
              <button
                type="button"
                data-testid="handoff-scope-board-btn"
                aria-pressed={scope === 'board'}
                onClick={() => {
                  setFallbackPromptText(null);
                  setScope('board');
                }}
                className="h-7 px-2 rounded-lg text-[11.5px] font-semibold cursor-pointer transition-all"
                style={{
                  background: scope === 'board' ? 'var(--oc-seg-active-bg)' : 'transparent',
                  boxShadow: scope === 'board' ? 'var(--oc-seg-active-shadow)' : 'none',
                  color: scope === 'board' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                }}
              >
                Board
              </button>
              {hasMultiplePages && (
                <button
                  type="button"
                  data-testid="handoff-scope-page-btn"
                  aria-label={`Current Page: ${activePageName}`}
                  aria-pressed={scope === 'page'}
                  title={`Hand off current page (${activePageName})`}
                  onClick={() => {
                    setFallbackPromptText(null);
                    setScope('page');
                  }}
                  className="h-7 px-1.5 rounded-lg text-[11.5px] font-semibold cursor-pointer transition-all truncate"
                  style={{
                    background: scope === 'page' ? 'var(--oc-seg-active-bg)' : 'transparent',
                    boxShadow: scope === 'page' ? 'var(--oc-seg-active-shadow)' : 'none',
                    color: scope === 'page' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  Page
                </button>
              )}
              {sections.length > 0 && (
                <button
                  type="button"
                  data-testid="handoff-scope-section-btn"
                  aria-pressed={scope === 'section'}
                  onClick={() => {
                    setFallbackPromptText(null);
                    setScope('section');
                    if (!sectionId && sections[0]) {
                      setSectionId(sections[0].id);
                    }
                  }}
                  className="h-7 px-2 rounded-lg text-[11.5px] font-semibold cursor-pointer transition-all"
                  style={{
                    background: scope === 'section' ? 'var(--oc-seg-active-bg)' : 'transparent',
                    boxShadow: scope === 'section' ? 'var(--oc-seg-active-shadow)' : 'none',
                    color: scope === 'section' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  Section
                </button>
              )}
              <button
                type="button"
                data-testid="handoff-scope-selection-btn"
                aria-pressed={scope === 'selection'}
                disabled={selectedArtboardIds.length === 0}
                onClick={() => {
                  setFallbackPromptText(null);
                  setScope('selection');
                }}
                className="h-7 px-2 rounded-lg text-[11.5px] font-semibold cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  background: scope === 'selection' ? 'var(--oc-seg-active-bg)' : 'transparent',
                  boxShadow: scope === 'selection' ? 'var(--oc-seg-active-shadow)' : 'none',
                  color: scope === 'selection' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                }}
              >
                Selection ({selectedArtboardIds.length})
              </button>
            </div>

            {scope === 'section' && sections.length > 0 && (
              <select
                data-testid="handoff-section-select"
                aria-label="Target section"
                value={sectionId}
                onChange={(e) => {
                  setFallbackPromptText(null);
                  setSectionId(e.target.value);
                }}
                className="w-full h-8 px-2.5 rounded-xl border text-[12px] outline-none"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            )}

            {isScopeEmpty && (
              <div
                data-testid="handoff-empty-scope-status"
                className="px-2 py-1.5 rounded-xl text-[11.5px]"
                style={{
                  background: 'var(--oc-surface-2)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                No screens in this scope. Select another scope or add screens.
              </div>
            )}
          </div>

          {/* Click-and-done actions */}
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              role="menuitem"
              data-testid="handoff-copy-implement-btn"
              disabled={isScopeEmpty || !resolvedData?.scoped.prompt}
              onClick={() => void handleCopyPrompt('implement')}
              className="w-full h-9 px-2.5 rounded-xl text-[12.5px] font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)] disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ color: 'var(--oc-text)' }}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <ClipboardCopy
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                />
                <span className="truncate">Copy Implement Prompt</span>
              </span>
              {implementCountLabel && (
                <span
                  className="text-[11px] font-medium tabular-nums shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                >
                  {implementCountLabel}
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="handoff-copy-feedback-btn"
              disabled={isScopeEmpty || !resolvedData?.feedbackPrompt}
              onClick={() => void handleCopyPrompt('feedback')}
              className="w-full h-9 px-2.5 rounded-xl text-[12.5px] font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)] disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ color: 'var(--oc-text)' }}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <MessageSquare
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-text-muted)' }}
                />
                <span className="truncate">Copy Feedback Prompt</span>
              </span>
              {resolvedData && resolvedData.openCommentCount > 0 && (
                <span
                  className="text-[11px] font-medium tabular-nums shrink-0"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  {resolvedData.openCommentCount} open
                </span>
              )}
            </button>

            {resolvedData?.zipHref && !isScopeEmpty ? (
              <a
                role="menuitem"
                href={resolvedData.zipHref}
                download
                data-testid="handoff-export-zip-btn"
                onClick={() => setOpen(false)}
                className="w-full h-9 px-2.5 rounded-xl text-[12.5px] font-medium flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                style={{ color: 'var(--oc-text)' }}
              >
                <Download
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-text-muted)' }}
                />
                <span className="truncate">Download .zip bundle</span>
              </a>
            ) : (
              <button
                type="button"
                role="menuitem"
                data-testid="handoff-export-zip-btn"
                disabled
                className="w-full h-9 px-2.5 rounded-xl text-[12.5px] font-medium flex items-center gap-2 opacity-40 cursor-not-allowed"
                style={{ color: 'var(--oc-text)' }}
              >
                <Download
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-text-muted)' }}
                />
                <span className="truncate">Download .zip bundle</span>
              </button>
            )}
          </div>

          {fallbackPromptText !== null && (
            <div
              className="pt-2 border-t flex flex-col gap-1.5"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <textarea
                ref={fallbackRef}
                data-testid="handoff-clipboard-fallback"
                readOnly
                value={fallbackPromptText}
                rows={4}
                aria-label="Generated handoff prompt"
                className="w-full rounded-xl p-2 oc-font-mono text-[10.5px] leading-relaxed outline-none resize-none"
                style={{
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              />
              <div className="text-[11px] px-0.5" style={{ color: 'var(--oc-text-muted)' }}>
                Clipboard unavailable. Press ⌘C / Ctrl+C to copy.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
