import {
  ArrowLeft,
  Check,
  ClipboardCopy,
  Code2,
  Download,
  Layers,
  MousePointerClick,
  Package,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type {
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardBrief,
  BoardFont,
  BoardSection,
  Comment,
  Flow,
} from '../../shared/types.js';
import type { HandoffPromptKind, HandoffViewMode } from '../hooks/useHandoffWorkspace.js';
import type { CanvasSection } from '../lib/board-meta.js';
import { buildFeedbackPrompt } from '../lib/feedback-prompt.js';
import {
  buildScopedHandoffPrompt,
  type HandoffPromptExtras,
  type HandoffScopeMode,
} from '../lib/handoff-prompt-extras.js';
import {
  buildIframeBridgeScript,
  type InspectedAssetEntry,
  type InspectedElementPayload,
} from '../lib/iframe-bridge.js';
import { isArtboardInSection } from '../lib/section-geometry.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { HandoffAssetsModal } from './HandoffAssetsModal.js';

export interface HandoffWorkspaceOverlayProps {
  open: boolean;
  board: Board | null;
  artboards: Artboard[];
  sections: CanvasSection[];
  flows: Flow[];
  notesCount: number;
  openComments: Comment[];
  pendingBriefs: BoardBrief[];
  auditByArtboardId: Record<string, ArtboardAuditReport>;
  selectedArtboardIds: string[];
  boardFonts: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  viewMode: HandoffViewMode;
  onChangeViewMode: (mode: HandoffViewMode) => void;
  scope: HandoffScopeMode;
  onChangeScope: (scope: HandoffScopeMode) => void;
  selectedSectionId: string | null;
  onChangeSelectedSectionId: (sectionId: string | null) => void;
  activeArtboardId: string | null;
  onChangeActiveArtboardId: (artboardId: string | null) => void;
  extras: HandoffPromptExtras;
  onChangeExtras: (extras: HandoffPromptExtras) => void;
  promptKind: HandoffPromptKind;
  onChangePromptKind: (kind: HandoffPromptKind) => void;
  onClose: () => void;
}

function buildCssSnippet(el: InspectedElementPayload): string {
  const lines = [
    `/* ${el.selector} */`,
    `font-family: ${el.styles.fontFamily};`,
    `font-size: ${el.styles.fontSize};`,
    `font-weight: ${el.styles.fontWeight};`,
    `line-height: ${el.styles.lineHeight};`,
  ];
  if (el.styles.letterSpacing && el.styles.letterSpacing !== 'normal') {
    lines.push(`letter-spacing: ${el.styles.letterSpacing};`);
  }
  lines.push(`color: ${el.styles.color};`);
  if (
    el.styles.backgroundColor &&
    el.styles.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
    el.styles.backgroundColor !== 'transparent'
  ) {
    lines.push(`background-color: ${el.styles.backgroundColor};`);
  }
  if (el.styles.padding && el.styles.padding !== '0px') {
    lines.push(`padding: ${el.styles.padding};`);
  }
  if (el.styles.borderRadius && el.styles.borderRadius !== '0px') {
    lines.push(`border-radius: ${el.styles.borderRadius};`);
  }
  lines.push(`width: ${Math.round(el.rect.width)}px;`);
  lines.push(`height: ${Math.round(el.rect.height)}px;`);
  return lines.join('\n');
}

export function HandoffWorkspaceOverlay({
  open,
  board,
  artboards,
  sections,
  flows,
  notesCount,
  openComments,
  pendingBriefs,
  auditByArtboardId,
  selectedArtboardIds,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  viewMode,
  onChangeViewMode,
  scope,
  onChangeScope,
  selectedSectionId,
  onChangeSelectedSectionId,
  activeArtboardId,
  onChangeActiveArtboardId,
  extras,
  onChangeExtras,
  promptKind,
  onChangePromptKind,
  onClose,
}: HandoffWorkspaceOverlayProps) {
  const [selectedElement, setSelectedElement] = useState<InspectedElementPayload | null>(null);
  const [showCssBlock, setShowCssBlock] = useState(false);
  const [cssCopied, setCssCopied] = useState(false);
  const [cssFallbackOpen, setCssFallbackOpen] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);
  const [promptFallbackHint, setPromptFallbackHint] = useState(false);

  const [assetsModalOpen, setAssetsModalOpen] = useState(false);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [assetsList, setAssetsList] = useState<InspectedAssetEntry[]>([]);

  const inspectIframeRef = useRef<HTMLIFrameElement | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cssFallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const assetRequestIdRef = useRef<string | null>(null);
  const assetTimeoutRef = useRef<number | null>(null);

  const activeArtboard = useMemo(
    () => artboards.find((a) => a.id === activeArtboardId) ?? artboards[0] ?? null,
    [activeArtboardId, artboards],
  );

  const inspectSrcDoc = useMemo(() => {
    if (!activeArtboard) return '';
    return renderArtboardDocument({
      artboard: activeArtboard,
      boardTokensCss: board?.tokensCss ?? '',
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
      bridgeScript: buildIframeBridgeScript(activeArtboard.id),
      pauseAnimations: true,
    });
  }, [activeArtboard, assetBaseUrl, board?.tokensCss, boardFonts, cloudCsp, vendorBaseUrl]);

  const scopedImplement = useMemo(() => {
    if (!board) {
      return null;
    }
    const boardSections: BoardSection[] = sections.map((s) => ({
      ...s,
      boardId: board.id,
      createdAt: '',
      updatedAt: '',
    }));
    return buildScopedHandoffPrompt({
      board,
      artboards,
      sections: boardSections,
      flows,
      notesCount,
      scope,
      selectedArtboardIds,
      selectedSectionId,
      extras,
    });
  }, [
    artboards,
    board,
    extras,
    flows,
    notesCount,
    scope,
    sections,
    selectedArtboardIds,
    selectedSectionId,
  ]);

  const feedbackPromptText = useMemo(() => {
    if (!board || !scopedImplement) return '';
    if (scopedImplement.isEmpty) return '';
    return buildFeedbackPrompt({
      board,
      openComments,
      artboards,
      pendingBriefs,
      flows,
      scopedArtboardIds: scopedImplement.scopedArtboardIds,
      auditByArtboardId,
    });
  }, [artboards, auditByArtboardId, board, flows, openComments, pendingBriefs, scopedImplement]);

  const activePromptText =
    promptKind === 'feedback' ? feedbackPromptText : (scopedImplement?.prompt ?? '');
  const scopedArtboards = scopedImplement?.targetArtboards ?? [];
  const isScopeEmpty = !scopedImplement || scopedImplement.isEmpty || scopedArtboards.length === 0;
  const zipHref =
    board && !isScopeEmpty
      ? `/api/boards/${encodeURIComponent(board.id)}/handoff.zip${scopedImplement.zipQueryParams ? `?${scopedImplement.zipQueryParams}` : ''}`
      : null;

  const postInspectMode = useCallback((enabled: boolean) => {
    const win = inspectIframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: 'oc:inspect-mode', enabled }, '*');
  }, []);

  useEffect(() => {
    if (!open) {
      setSelectedElement(null);
      setShowCssBlock(false);
      setCssCopied(false);
      setCssFallbackOpen(false);
      setPromptCopied(false);
      setPromptFallbackHint(false);
      setAssetsModalOpen(false);
      setAssetsLoading(false);
      setAssetsList([]);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !assetsModalOpen) {
        e.preventDefault();
        if (selectedElement) {
          setSelectedElement(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assetsModalOpen, onClose, open, selectedElement]);

  useEffect(() => {
    void activeArtboard?.id;
    if (!open) return;
    setSelectedElement(null);
    setCssFallbackOpen(false);
    setCssCopied(false);
    postInspectMode(viewMode === 'inspect');
  }, [activeArtboard?.id, open, postInspectMode, viewMode]);

  useEffect(() => {
    void activeArtboard?.id;
    if (!open) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'oc:inspect-element-picked') {
        if (activeArtboard && data.artboardId === activeArtboard.id) {
          setSelectedElement(data.element ?? null);
          setCssCopied(false);
          setCssFallbackOpen(false);
        }
      } else if (data.type === 'oc:inspect-escape') {
        if (activeArtboard && data.artboardId === activeArtboard.id) {
          setSelectedElement((prev) => {
            if (prev) return null;
            onClose();
            return null;
          });
        }
      } else if (data.type === 'oc:inspect-assets-list') {
        if (
          assetRequestIdRef.current &&
          data.requestId &&
          data.requestId !== assetRequestIdRef.current
        ) {
          return;
        }
        if (assetTimeoutRef.current !== null) {
          window.clearTimeout(assetTimeoutRef.current);
          assetTimeoutRef.current = null;
        }
        setAssetsList(Array.isArray(data.assets) ? (data.assets as InspectedAssetEntry[]) : []);
        setAssetsLoading(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeArtboard, onClose, open]);

  if (!open || !board) return null;

  const handleOpenAssets = () => {
    setAssetsModalOpen(true);
    setAssetsLoading(true);
    setAssetsList([]);
    const reqId = `assets-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    assetRequestIdRef.current = reqId;

    if (assetTimeoutRef.current !== null) {
      window.clearTimeout(assetTimeoutRef.current);
    }
    assetTimeoutRef.current = window.setTimeout(() => {
      setAssetsLoading(false);
      assetTimeoutRef.current = null;
    }, 1500);

    const win = inspectIframeRef.current?.contentWindow;
    if (win) {
      win.postMessage({ type: 'oc:inspect-collect-assets', requestId: reqId }, '*');
    } else {
      window.clearTimeout(assetTimeoutRef.current);
      assetTimeoutRef.current = null;
      setAssetsLoading(false);
    }
  };

  const cssText = selectedElement ? buildCssSnippet(selectedElement) : '';

  const handleCopyCss = async () => {
    if (!cssText) return;
    try {
      await navigator.clipboard.writeText(cssText);
      setCssCopied(true);
      setCssFallbackOpen(false);
      window.setTimeout(() => setCssCopied(false), 1800);
    } catch {
      setCssFallbackOpen(true);
      window.requestAnimationFrame(() => cssFallbackRef.current?.select());
    }
  };

  const handleCopyPrompt = async () => {
    if (!activePromptText || isScopeEmpty) return;
    try {
      await navigator.clipboard.writeText(activePromptText);
      setPromptCopied(true);
      setPromptFallbackHint(false);
      window.setTimeout(() => setPromptCopied(false), 1800);
    } catch {
      setPromptFallbackHint(true);
      promptTextareaRef.current?.focus();
      promptTextareaRef.current?.select();
    }
  };

  return (
    <div
      data-testid="handoff-workspace-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Handoff and Dev Inspect workspace"
      className="fixed inset-0 z-[70] flex flex-col overflow-hidden"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      {/* Top Navigation Bar */}
      <header
        className="relative z-10 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
        style={{
          background: 'var(--oc-glass-bg)',
          borderBottom: '1px solid var(--oc-border)',
          backdropFilter: 'blur(16px)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="handoff-back-btn"
            onClick={onClose}
            className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div
            className="inline-flex items-center p-0.5 rounded-full shrink-0"
            style={{
              background: 'var(--oc-surface)',
              border: '1px solid var(--oc-border)',
            }}
          >
            <button
              type="button"
              data-testid="handoff-mode-inspect-btn"
              aria-pressed={viewMode === 'inspect'}
              onClick={() => onChangeViewMode('inspect')}
              className="h-7 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              style={{
                background: viewMode === 'inspect' ? 'var(--oc-active-row-bg)' : 'transparent',
                color: viewMode === 'inspect' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              <span>Inspect</span>
            </button>
            <button
              type="button"
              data-testid="handoff-mode-bundle-btn"
              aria-pressed={viewMode === 'bundle'}
              onClick={() => onChangeViewMode('bundle')}
              className="h-7 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              style={{
                background: viewMode === 'bundle' ? 'var(--oc-active-row-bg)' : 'transparent',
                color: viewMode === 'bundle' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Handoff</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          {artboards.length > 0 && (
            <select
              data-testid="handoff-screen-select"
              aria-label="Active screen"
              value={activeArtboard?.id ?? ''}
              onChange={(e) => onChangeActiveArtboardId(e.target.value || null)}
              className="h-8 px-2.5 rounded-full text-[12px] font-medium max-w-[160px] sm:max-w-[220px] truncate outline-none"
              style={{
                background: 'var(--oc-surface)',
                border: '1px solid var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              {artboards.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            data-testid="handoff-assets-btn"
            disabled={!activeArtboard}
            onClick={handleOpenAssets}
            className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-40"
            style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Assets</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Inspect Canvas Stage (hidden visually in bundle mode on small screens, mounted so Assets can query iframe) */}
        <div
          className={`flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center p-4 overflow-auto ${
            viewMode === 'bundle' ? 'hidden' : 'flex'
          }`}
        >
          {activeArtboard ? (
            <div
              className="m-auto rounded-2xl overflow-hidden shadow-xl shrink-0"
              style={{
                width: Math.min(activeArtboard.width, 960),
                maxWidth: '100%',
                height: Math.min(activeArtboard.height, 720),
                background: '#ffffff',
                border: '1px solid var(--oc-border)',
              }}
            >
              <iframe
                ref={inspectIframeRef}
                data-testid="handoff-inspect-iframe"
                title={`Inspect ${activeArtboard.title}`}
                sandbox="allow-scripts"
                srcDoc={inspectSrcDoc}
                onLoad={() => postInspectMode(viewMode === 'inspect')}
                className="w-full h-full border-0"
              />
            </div>
          ) : (
            <div className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
              Add a screen to inspect elements and assets.
            </div>
          )}
        </div>

        {/* Inspect Right / Bottom Panel */}
        {viewMode === 'inspect' && (
          <aside
            data-testid="handoff-inspect-panel"
            className="w-full lg:w-80 xl:w-96 shrink-0 p-4 overflow-y-auto flex flex-col gap-3 max-h-[45vh] lg:max-h-none"
            style={{
              background: 'var(--oc-glass-bg)',
              borderTop: '1px solid var(--oc-border)',
              borderLeft: '1px solid var(--oc-border)',
              backdropFilter: 'blur(16px)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-semibold" style={{ color: 'var(--oc-text)' }}>
                Element Inspector
              </h2>
              {selectedElement && (
                <button
                  type="button"
                  data-testid="handoff-view-css-btn"
                  onClick={() => setShowCssBlock((v) => !v)}
                  className="h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  style={{
                    background: showCssBlock ? 'var(--oc-accent-soft)' : 'var(--oc-orb)',
                    color: showCssBlock ? 'var(--oc-accent)' : 'var(--oc-text)',
                  }}
                >
                  <Code2 className="w-3 h-3" />
                  <span>{showCssBlock ? 'Hide CSS' : 'View CSS'}</span>
                </button>
              )}
            </div>

            {!selectedElement ? (
              <div
                data-testid="handoff-inspect-empty"
                className="rounded-2xl p-4 text-[12px] leading-relaxed"
                style={{
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-border)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                Click any element in the preview to inspect its computed typography, colors,
                spacing, and dimensions. Press Escape to clear selection or exit.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div
                  className="rounded-2xl p-3 flex flex-col gap-1"
                  style={{
                    background: 'var(--oc-surface)',
                    border: '1px solid var(--oc-border)',
                  }}
                >
                  <div
                    data-testid="handoff-inspect-selector"
                    className="oc-font-mono text-[11.5px] font-semibold break-all"
                    style={{ color: 'var(--oc-accent)' }}
                  >
                    {selectedElement.selector}
                  </div>
                  {selectedElement.textSnippet && (
                    <div
                      className="text-[11.5px] truncate"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      “{selectedElement.textSnippet}”
                    </div>
                  )}
                  <div
                    data-testid="handoff-inspect-dimensions"
                    className="oc-font-mono tabular-nums text-[11px] pt-1"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    {Math.round(selectedElement.rect.width)} ×{' '}
                    {Math.round(selectedElement.rect.height)} px
                  </div>
                </div>

                {/* Typography */}
                <div
                  className="rounded-2xl p-3 flex flex-col gap-1.5 text-[11.5px]"
                  style={{
                    background: 'var(--oc-surface)',
                    border: '1px solid var(--oc-border)',
                  }}
                >
                  <div className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                    Typography
                  </div>
                  <div
                    data-testid="handoff-inspect-typography"
                    className="oc-font-mono text-[11px] flex flex-col gap-0.5"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    <span className="truncate">{selectedElement.styles.fontFamily}</span>
                    <span>
                      {selectedElement.styles.fontSize} · weight {selectedElement.styles.fontWeight}{' '}
                      · line-height {selectedElement.styles.lineHeight}
                    </span>
                  </div>
                </div>

                {/* Colors */}
                <div
                  className="rounded-2xl p-3 flex flex-col gap-2 text-[11.5px]"
                  style={{
                    background: 'var(--oc-surface)',
                    border: '1px solid var(--oc-border)',
                  }}
                >
                  <div className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                    Colors & Spacing
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      data-testid="handoff-inspect-color-swatch"
                      className="w-4 h-4 rounded-md shrink-0"
                      style={{
                        background: selectedElement.styles.color,
                        border: '1px solid var(--oc-border)',
                      }}
                    />
                    <span
                      className="oc-font-mono text-[11px] truncate"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      color: {selectedElement.styles.color}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="w-4 h-4 rounded-md shrink-0"
                      style={{
                        background: selectedElement.styles.backgroundColor,
                        border: '1px solid var(--oc-border)',
                      }}
                    />
                    <span
                      className="oc-font-mono text-[11px] truncate"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      bg: {selectedElement.styles.backgroundColor}
                    </span>
                  </div>
                  <div
                    className="oc-font-mono text-[11px]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    padding: {selectedElement.styles.padding} · radius:{' '}
                    {selectedElement.styles.borderRadius}
                  </div>
                </div>

                {showCssBlock && (
                  <pre
                    data-testid="handoff-inspect-css-block"
                    className="oc-font-mono text-[10.5px] p-3 rounded-2xl overflow-x-auto"
                    style={{
                      background: 'var(--oc-surface)',
                      border: '1px solid var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    {cssText}
                  </pre>
                )}

                <button
                  type="button"
                  data-testid="handoff-copy-css-btn"
                  onClick={() => void handleCopyCss()}
                  className="oc-sky-cta h-8 px-3.5 rounded-full text-[12px] font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {cssCopied ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  )}
                  <span>{cssCopied ? 'Copied CSS' : 'Copy CSS'}</span>
                </button>

                {cssFallbackOpen && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                      Clipboard unavailable — press ⌘C / Ctrl+C to copy:
                    </span>
                    <textarea
                      ref={cssFallbackRef}
                      readOnly
                      rows={4}
                      value={cssText}
                      onFocus={(e) => e.currentTarget.select()}
                      className="oc-font-mono text-[10.5px] p-2 rounded-xl w-full resize-none"
                      style={{
                        background: 'var(--oc-surface)',
                        color: 'var(--oc-text)',
                        border: '1px solid var(--oc-border)',
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Handoff Bundle Workspace */}
        {viewMode === 'bundle' && (
          <div
            data-testid="handoff-bundle-panel"
            className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 flex flex-col gap-4 max-w-4xl w-full mx-auto"
          >
            {/* Scope & Section Picker */}
            <div
              className="oc-glass-panel rounded-2xl p-4 flex flex-col gap-3"
              style={{ border: '1px solid var(--oc-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="inline-flex items-center p-0.5 rounded-full"
                  style={{
                    background: 'var(--oc-surface)',
                    border: '1px solid var(--oc-border)',
                  }}
                >
                  <button
                    type="button"
                    data-testid="handoff-scope-board-btn"
                    aria-pressed={scope === 'board'}
                    onClick={() => onChangeScope('board')}
                    className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer"
                    style={{
                      background: scope === 'board' ? 'var(--oc-active-row-bg)' : 'transparent',
                      color: scope === 'board' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    Board
                  </button>
                  <button
                    type="button"
                    data-testid="handoff-scope-section-btn"
                    aria-pressed={scope === 'section'}
                    disabled={sections.length === 0}
                    onClick={() => {
                      if (!selectedSectionId && sections[0]) {
                        onChangeSelectedSectionId(sections[0].id);
                      }
                      onChangeScope('section');
                    }}
                    className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{
                      background: scope === 'section' ? 'var(--oc-active-row-bg)' : 'transparent',
                      color: scope === 'section' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    Section
                  </button>
                  <button
                    type="button"
                    data-testid="handoff-scope-selection-btn"
                    aria-pressed={scope === 'selection'}
                    disabled={selectedArtboardIds.length === 0}
                    onClick={() => onChangeScope('selection')}
                    className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{
                      background: scope === 'selection' ? 'var(--oc-active-row-bg)' : 'transparent',
                      color: scope === 'selection' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    Selection ({selectedArtboardIds.length})
                  </button>
                </div>

                {scope === 'section' && sections.length > 0 && (
                  <select
                    data-testid="handoff-section-select"
                    aria-label="Handoff section"
                    value={selectedSectionId ?? sections[0]?.id ?? ''}
                    onChange={(e) => onChangeSelectedSectionId(e.target.value || null)}
                    className="h-8 px-3 rounded-full text-[12px] font-medium outline-none max-w-full"
                    style={{
                      background: 'var(--oc-surface)',
                      border: '1px solid var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    {sections.map((sec) => {
                      const secCount = artboards.filter((a) => isArtboardInSection(a, sec)).length;
                      return (
                        <option key={sec.id} value={sec.id}>
                          {sec.title} ({secCount})
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              {/* Scoped Thumbnail Strip */}
              <div
                data-testid="handoff-thumbnail-strip"
                className="flex items-center gap-2 overflow-x-auto pb-1"
              >
                {scopedArtboards.length === 0 ? (
                  <div
                    data-testid="handoff-empty-scope-status"
                    className="text-[12px] py-2"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    No screens in this scope. Select another scope or add screens to export.
                  </div>
                ) : (
                  scopedArtboards.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      data-testid={`handoff-thumb-${a.id}`}
                      onClick={() => {
                        onChangeActiveArtboardId(a.id);
                        onChangeViewMode('inspect');
                      }}
                      className="px-3 py-2 rounded-xl text-left shrink-0 cursor-pointer transition-colors"
                      style={{
                        background:
                          a.id === activeArtboard?.id
                            ? 'var(--oc-accent-soft)'
                            : 'var(--oc-surface)',
                        border: '1px solid var(--oc-border)',
                      }}
                    >
                      <div
                        className="text-[11.5px] font-semibold truncate max-w-[140px]"
                        style={{ color: 'var(--oc-text)' }}
                      >
                        {a.title}
                      </div>
                      <div
                        className="oc-font-mono tabular-nums text-[10.5px]"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        {a.width}×{a.height}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Prompt Kind + Extras + Preview */}
            <div
              className="oc-glass-panel rounded-2xl p-4 flex flex-col gap-3 flex-1 min-h-0"
              style={{ border: '1px solid var(--oc-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="inline-flex items-center p-0.5 rounded-full"
                  style={{
                    background: 'var(--oc-surface)',
                    border: '1px solid var(--oc-border)',
                  }}
                >
                  <button
                    type="button"
                    data-testid="handoff-prompt-implement-btn"
                    aria-pressed={promptKind === 'implement'}
                    onClick={() => onChangePromptKind('implement')}
                    className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer"
                    style={{
                      background:
                        promptKind === 'implement' ? 'var(--oc-active-row-bg)' : 'transparent',
                      color: promptKind === 'implement' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    Implement prompt
                  </button>
                  <button
                    type="button"
                    data-testid="handoff-prompt-feedback-btn"
                    aria-pressed={promptKind === 'feedback'}
                    onClick={() => onChangePromptKind('feedback')}
                    className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer"
                    style={{
                      background:
                        promptKind === 'feedback' ? 'var(--oc-active-row-bg)' : 'transparent',
                      color: promptKind === 'feedback' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    Feedback prompt
                  </button>
                </div>

                {promptKind === 'implement' && (
                  <div className="flex flex-wrap items-center gap-3 text-[12px]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="handoff-extra-shared-styles"
                        checked={extras.includeSharedStyles}
                        onChange={(e) =>
                          onChangeExtras({ ...extras, includeSharedStyles: e.target.checked })
                        }
                      />
                      <span>Shared styles</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="handoff-extra-assets"
                        checked={extras.includeAssets}
                        onChange={(e) =>
                          onChangeExtras({ ...extras, includeAssets: e.target.checked })
                        }
                      />
                      <span>Assets</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="handoff-extra-prototype-links"
                        checked={extras.includePrototypeLinks}
                        onChange={(e) =>
                          onChangeExtras({ ...extras, includePrototypeLinks: e.target.checked })
                        }
                      />
                      <span>Prototype links</span>
                    </label>
                  </div>
                )}
              </div>

              <textarea
                ref={promptTextareaRef}
                data-testid="handoff-prompt-preview"
                readOnly
                rows={10}
                value={activePromptText}
                placeholder="No prompt available for an empty scope."
                className="oc-font-mono text-[11.5px] leading-relaxed p-3 rounded-xl w-full flex-1 min-h-[180px] resize-y outline-none"
                style={{
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              />

              {promptFallbackHint && (
                <div className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                  Clipboard unavailable — prompt text selected above, press ⌘C / Ctrl+C to copy.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                {zipHref ? (
                  <a
                    href={zipHref}
                    download
                    data-testid="handoff-export-zip-btn"
                    className="h-9 px-4 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .zip</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    data-testid="handoff-export-zip-btn"
                    disabled
                    className="h-9 px-4 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 opacity-40 cursor-not-allowed"
                    style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .zip</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="handoff-copy-prompt-btn"
                  disabled={isScopeEmpty || !activePromptText}
                  onClick={() => void handleCopyPrompt()}
                  className="oc-sky-cta h-9 px-4 rounded-full text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {promptCopied ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  )}
                  <span>{promptCopied ? 'Copied!' : 'Copy prompt'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <HandoffAssetsModal
        open={assetsModalOpen}
        loading={assetsLoading}
        assets={assetsList}
        artboardTitle={activeArtboard?.title ?? 'Screen'}
        onClose={() => setAssetsModalOpen(false)}
      />
    </div>
  );
}
