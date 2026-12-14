import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import {
  AlertTriangle,
  Check,
  Copy,
  FileCode2,
  Maximize2,
  Minimize2,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  extractStyleBlocksFromHtml,
  resolveEffectiveTokens,
  serializeRootTokensCss,
} from '../../shared/css-tokens.js';
import { type Artboard, MAX_ARTBOARD_HTML_BYTES } from '../../shared/types.js';
import {
  beginCodeSave,
  type CodeBufferState,
  completeCodeSave,
  createCodeBufferState,
  discardCodeDraft,
  editCodeDraft,
  failCodeSave,
  isCodeBufferDirty,
  receiveExternalArtboardUpdate,
  resolveConflictKeepMine,
  resolveConflictReloadExternal,
} from '../lib/code-editor-state.js';
import type { LiveCodeDraftSnapshot } from './CodeViewerModal.js';

export interface CodeEditorPanelProps {
  artboard: Artboard;
  boardTokensCss?: string;
  expanded: boolean;
  discardSignal: number;
  onToggleExpand: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onDraftSnapshotChange?: (snapshot: LiveCodeDraftSnapshot | null) => void;
  onOpenFullViewer?: () => void;
  onPreviewHtmlChange: (artboardId: string, html: string | null) => void;
  onSaveHtml: (artboardId: string, html: string) => Promise<Artboard>;
}

const OC_CODEMIRROR_THEME = EditorView.theme({
  '&': {
    backgroundColor: 'var(--oc-bg)',
    color: 'var(--oc-text)',
    fontFamily: 'var(--oc-font-mono, monospace)',
    fontSize: '12px',
    height: '100%',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'inherit',
  },
  '.cm-content': {
    caretColor: 'var(--oc-brand)',
    padding: '8px 0',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--oc-surface)',
    color: 'var(--oc-text-subtle)',
    borderRight: '1px solid var(--oc-border)',
  },
  '.cm-activeLineGutter, .cm-activeLine': {
    backgroundColor: 'var(--oc-surface)',
  },
  '&.cm-focused .cm-cursor': {
    borderLeftColor: 'var(--oc-brand)',
  },
  '&.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--oc-accent-soft)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--oc-surface)',
    color: 'var(--oc-text)',
    borderTop: '1px solid var(--oc-border)',
    borderBottom: '1px solid var(--oc-border)',
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--oc-warning-bg)',
    outline: '1px solid var(--oc-warning)',
  },
});

const OC_HIGHLIGHT_STYLE = HighlightStyle.define([
  { tag: tags.tagName, color: 'var(--oc-brand)' },
  { tag: tags.attributeName, color: 'var(--oc-accent)' },
  { tag: tags.attributeValue, color: 'var(--oc-success)' },
  { tag: tags.string, color: 'var(--oc-success)' },
  { tag: tags.comment, color: 'var(--oc-text-subtle)', fontStyle: 'italic' },
  { tag: tags.keyword, color: 'var(--oc-warning)' },
  { tag: tags.number, color: 'var(--oc-accent)' },
]);

export function CodeEditorPanel({
  artboard,
  boardTokensCss = '',
  expanded,
  discardSignal,
  onToggleExpand,
  onDirtyChange,
  onDraftSnapshotChange,
  onOpenFullViewer,
  onPreviewHtmlChange,
  onSaveHtml,
}: CodeEditorPanelProps) {
  const [buffer, setBuffer] = useState<CodeBufferState>(() =>
    createCodeBufferState(artboard.html, artboard.currentVersionId),
  );
  const [codeMode, setCodeMode] = useState<'html' | 'css'>('html');
  const [copied, setCopied] = useState(false);
  const [copyFallbackHint, setCopyFallbackHint] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const cssViewerRef = useRef<HTMLTextAreaElement | null>(null);

  const bufferRef = useRef(buffer);
  bufferRef.current = buffer;
  const artboardIdRef = useRef(artboard.id);
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const isSyncingDocRef = useRef(false);
  const saveActionRef = useRef<() => Promise<void>>(async () => {});
  const lastArtboardIdRef = useRef(artboard.id);
  const lastDiscardSignalRef = useRef(discardSignal);

  const dirty = isCodeBufferDirty(buffer);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onDraftSnapshotChange?.({
      artboardId: artboard.id,
      html: buffer.draftHtml,
      dirty,
      oversized: buffer.oversized,
    });
  }, [artboard.id, buffer.draftHtml, buffer.oversized, dirty, onDraftSnapshotChange]);

  useEffect(() => {
    return () => {
      onDirtyChange(false);
      onDraftSnapshotChange?.(null);
    };
  }, [onDirtyChange, onDraftSnapshotChange]);

  // Clear preview on unmount or artboard switch
  useEffect(() => {
    const activeId = artboard.id;
    return () => {
      onPreviewHtmlChange(activeId, null);
      onDirtyChange(false);
    };
  }, [artboard.id, onDirtyChange, onPreviewHtmlChange]);

  const syncEditorDoc = (nextText: string) => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const currentText = view.state.doc.toString();
    if (currentText === nextText) {
      return;
    }
    isSyncingDocRef.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: nextText },
      });
    } finally {
      isSyncingDocRef.current = false;
    }
  };

  const handleSave = async () => {
    const current = bufferRef.current;
    if (!isCodeBufferDirty(current) || current.oversized || current.saving) {
      return;
    }
    const targetId = artboardIdRef.current;
    const submittedHtml = current.draftHtml;
    setBuffer((prev) => beginCodeSave(prev));
    try {
      const updated = await onSaveHtml(targetId, submittedHtml);
      if (artboardIdRef.current !== targetId) {
        return;
      }
      setBuffer((prev) =>
        completeCodeSave(prev, updated.html, updated.currentVersionId, submittedHtml),
      );
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1500);
      if (bufferRef.current.draftHtml === submittedHtml) {
        onPreviewHtmlChange(targetId, null);
      }
    } catch (err) {
      if (artboardIdRef.current !== targetId) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to save HTML.';
      setBuffer((prev) => failCodeSave(prev, message));
    }
  };
  saveActionRef.current = handleSave;

  // Initialize CodeMirror 6 once per mounted panel
  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) {
      return;
    }

    const startState = EditorState.create({
      doc: bufferRef.current.draftHtml,
      extensions: [
        lineNumbers(),
        EditorView.lineWrapping,
        history(),
        search(),
        html(),
        syntaxHighlighting(OC_HIGHLIGHT_STYLE),
        OC_CODEMIRROR_THEME,
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              void saveActionRef.current();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || isSyncingDocRef.current) {
            return;
          }
          const nextDoc = update.state.doc.toString();
          setBuffer((prev) => editCodeDraft(prev, nextDoc));
        }),
      ],
    });

    const view = new EditorView({
      state: startState,
      parent: host,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Reset on artboard switch, or handle external /ws artboard:changed updates
  // biome-ignore lint/correctness/useExhaustiveDependencies: syncs CodeMirror doc intentionally when artboard props change
  useEffect(() => {
    if (lastArtboardIdRef.current !== artboard.id) {
      lastArtboardIdRef.current = artboard.id;
      artboardIdRef.current = artboard.id;
      const fresh = createCodeBufferState(artboard.html, artboard.currentVersionId);
      setBuffer(fresh);
      syncEditorDoc(fresh.draftHtml);
      onPreviewHtmlChange(artboard.id, null);
      return;
    }

    const nextState = receiveExternalArtboardUpdate(
      bufferRef.current,
      artboard.html,
      artboard.currentVersionId,
    );
    if (nextState !== bufferRef.current) {
      setBuffer(nextState);
      if (!isCodeBufferDirty(nextState)) {
        syncEditorDoc(nextState.draftHtml);
        onPreviewHtmlChange(artboard.id, null);
      }
    }
  }, [artboard.id, artboard.html, artboard.currentVersionId, onPreviewHtmlChange]);

  // Respond to external Discard Preview action from canvas error banner
  // biome-ignore lint/correctness/useExhaustiveDependencies: responds strictly to discardSignal increments
  useEffect(() => {
    if (discardSignal === lastDiscardSignalRef.current) {
      return;
    }
    lastDiscardSignalRef.current = discardSignal;
    const reset = discardCodeDraft(bufferRef.current);
    setBuffer(reset);
    syncEditorDoc(reset.draftHtml);
    onPreviewHtmlChange(artboard.id, null);
  }, [discardSignal, artboard.id, onPreviewHtmlChange]);

  // Debounced 350ms live preview while dirty and within 512 KB
  useEffect(() => {
    if (!dirty) {
      onPreviewHtmlChange(artboard.id, null);
      return;
    }
    if (buffer.oversized) {
      return;
    }
    const timer = window.setTimeout(() => {
      onPreviewHtmlChange(artboard.id, buffer.draftHtml);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [artboard.id, buffer.draftHtml, buffer.oversized, dirty, onPreviewHtmlChange]);

  const handleDiscard = () => {
    const reset = discardCodeDraft(buffer);
    setBuffer(reset);
    syncEditorDoc(reset.draftHtml);
    onPreviewHtmlChange(artboard.id, null);
  };

  const handleReloadExternal = () => {
    const reloaded = resolveConflictReloadExternal(buffer);
    setBuffer(reloaded);
    syncEditorDoc(reloaded.draftHtml);
    onPreviewHtmlChange(artboard.id, null);
  };

  const handleKeepMine = () => {
    setBuffer((prev) => resolveConflictKeepMine(prev));
  };

  const resolvedCssText = useMemo(() => {
    const tokens = resolveEffectiveTokens(
      buffer.draftHtml,
      boardTokensCss,
      artboard.tokensCss,
      artboard.tweakControls,
    );
    const tokenRecord: Record<string, string> = {};
    for (const token of tokens) {
      tokenRecord[token.name] = token.value;
    }
    const rootCss = serializeRootTokensCss(tokenRecord);
    const styleBlocks = extractStyleBlocksFromHtml(buffer.draftHtml)
      .map((s) => s.trim())
      .filter(Boolean);
    return (
      [rootCss, ...styleBlocks].filter(Boolean).join('\n\n') ||
      '/* No CSS tokens or style rules defined */'
    );
  }, [artboard.tokensCss, artboard.tweakControls, boardTokensCss, buffer.draftHtml]);

  const handleCopy = async () => {
    const textToCopy = codeMode === 'css' ? resolvedCssText : buffer.draftHtml;
    setCopyFallbackHint(false);
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      if (codeMode === 'css' && cssViewerRef.current) {
        cssViewerRef.current.focus();
        cssViewerRef.current.select();
      }
      setCopyFallbackHint(true);
    }
  };

  const kbUsed = (buffer.bytes / 1024).toFixed(1);
  const maxKb = Math.round(MAX_ARTBOARD_HTML_BYTES / 1024);

  return (
    <div data-testid="code-editor-panel" className="flex-1 min-h-0 flex flex-col pt-2.5 gap-2">
      {/* Breathable single-row non-wrapping Code toolbar */}
      <div
        data-testid="code-toolbar"
        className="flex flex-nowrap items-center justify-between gap-1.5 shrink-0"
      >
        <div
          role="group"
          aria-label="Code view mode"
          className="inline-flex items-center rounded-lg p-0.5 border text-[11px] font-medium shrink-0"
          style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
        >
          <button
            type="button"
            data-testid="code-tab-html"
            onClick={() => {
              setCodeMode('html');
              setCopyFallbackHint(false);
            }}
            className="px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap"
            style={
              codeMode === 'html'
                ? {
                    background: 'var(--oc-surface)',
                    color: 'var(--oc-text)',
                    fontWeight: 600,
                    boxShadow: 'var(--oc-seg-active-shadow)',
                  }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            HTML
          </button>
          <button
            type="button"
            data-testid="code-tab-css"
            onClick={() => {
              setCodeMode('css');
              setCopyFallbackHint(false);
            }}
            className="px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap"
            style={
              codeMode === 'css'
                ? {
                    background: 'var(--oc-surface)',
                    color: 'var(--oc-text)',
                    fontWeight: 600,
                    boxShadow: 'var(--oc-seg-active-shadow)',
                  }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            CSS
          </button>
        </div>

        <div className="flex flex-nowrap items-center gap-1 shrink-0">
          {codeMode === 'html' && (
            <button
              type="button"
              aria-label="Search in HTML"
              title="Find (⌘F)"
              onClick={() => {
                if (viewRef.current) {
                  viewRef.current.focus();
                  openSearchPanel(viewRef.current);
                }
              }}
              className="oc-tactile h-7 w-7 rounded-lg border inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] shrink-0"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            data-testid={codeMode === 'css' ? 'code-copy-css-btn' : 'code-copy-html-btn'}
            aria-label={codeMode === 'css' ? 'Copy CSS' : 'Copy HTML'}
            title={codeMode === 'css' ? 'Copy CSS' : 'Copy HTML'}
            onClick={() => void handleCopy()}
            className={`oc-tactile h-7 rounded-lg border inline-flex items-center justify-center gap-1 text-[11px] font-medium cursor-pointer hover:bg-[var(--oc-active)] whitespace-nowrap shrink-0 ${
              expanded || codeMode === 'css' ? 'px-2.5' : 'w-7'
            }`}
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: copied ? 'var(--oc-success)' : 'var(--oc-text-muted)',
            }}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {(expanded || codeMode === 'css') && (
              <span>{copied ? 'Copied' : codeMode === 'css' ? 'Copy CSS' : 'Copy'}</span>
            )}
          </button>
          <button
            type="button"
            data-testid="code-expand-toggle"
            aria-label={expanded ? 'Collapse code drawer' : 'Expand code drawer'}
            title={expanded ? 'Collapse drawer' : 'Expand drawer'}
            onClick={onToggleExpand}
            className="oc-tactile h-7 w-7 rounded-lg border inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] shrink-0"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-muted)',
            }}
          >
            {expanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
          {onOpenFullViewer && (
            <button
              type="button"
              data-testid="code-open-modal-btn"
              aria-label="Open Full Viewer"
              title="Open Full Viewer (⇧C)"
              onClick={onOpenFullViewer}
              className={`oc-tactile h-7 rounded-lg border inline-flex items-center justify-center gap-1 text-[11px] font-medium cursor-pointer hover:bg-[var(--oc-active)] whitespace-nowrap shrink-0 ${
                expanded ? 'px-2.5' : 'w-7'
              }`}
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              {expanded && <span>Full view</span>}
            </button>
          )}
        </div>
      </div>

      {buffer.oversized && (
        <div
          data-testid="code-oversized-banner"
          className="rounded-md border px-2.5 py-2 text-[11px] flex items-center gap-2 shrink-0"
          style={{
            background: 'var(--oc-danger-bg)',
            borderColor: 'var(--oc-danger)',
            color: 'var(--oc-danger)',
          }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>HTML exceeds {maxKb} KB UTF-8 limit. Trim before saving.</span>
        </div>
      )}

      {buffer.conflict && (
        <div
          data-testid="code-conflict-banner"
          className="rounded-md border px-2.5 py-2 text-[11px] space-y-1.5 shrink-0"
          style={{
            background: 'var(--oc-warning-bg)',
            borderColor: 'var(--oc-warning)',
            color: 'var(--oc-text)',
          }}
        >
          <div className="font-medium" style={{ color: 'var(--oc-warning)' }}>
            External HTML update received while editing.
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="code-conflict-reload"
              onClick={handleReloadExternal}
              className="px-2 py-1 rounded border text-[11px] font-medium cursor-pointer"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              Reload External
            </button>
            <button
              type="button"
              data-testid="code-conflict-keep"
              onClick={handleKeepMine}
              className="px-2 py-1 rounded text-[11px] font-medium text-white cursor-pointer"
              style={{ background: 'var(--oc-brand)' }}
            >
              Keep Mine
            </button>
          </div>
        </div>
      )}

      {buffer.saveError && (
        <div
          data-testid="code-save-error"
          className="rounded-md border px-2.5 py-1.5 text-[11px] shrink-0"
          style={{
            background: 'var(--oc-danger-bg)',
            borderColor: 'var(--oc-danger)',
            color: 'var(--oc-danger)',
          }}
        >
          {buffer.saveError}
        </div>
      )}

      {copyFallbackHint && (
        <div
          data-testid="code-copy-fallback-hint"
          className="rounded-md border px-2.5 py-1.5 text-[11px] shrink-0"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          Clipboard unavailable — press ⌘C / Ctrl+C to copy selected code.
        </div>
      )}

      {codeMode === 'css' && (
        <textarea
          ref={cssViewerRef}
          readOnly
          data-testid="code-css-viewer"
          aria-label="Resolved CSS"
          value={resolvedCssText}
          className="flex-1 min-h-0 w-full rounded-md border p-2.5 text-[11.5px] oc-font-mono resize-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
          style={{
            background: 'var(--oc-bg)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        />
      )}

      <div
        ref={editorHostRef}
        data-testid="code-editor-host"
        className={`${codeMode === 'css' ? 'hidden' : 'flex-1'} min-h-0 rounded-md border overflow-hidden`}
        style={{
          background: 'var(--oc-bg)',
          borderColor: 'var(--oc-border)',
        }}
      />

      {codeMode === 'html' && (
        <div
          className="pt-2.5 flex items-center justify-between gap-2 shrink-0"
          style={{ borderTop: '1px solid var(--oc-border)' }}
        >
          <span
            data-testid="code-byte-counter"
            className="text-[11px] oc-font-mono tabular-nums whitespace-nowrap"
            style={{ color: buffer.oversized ? 'var(--oc-danger)' : 'var(--oc-text-subtle)' }}
          >
            {kbUsed} / {maxKb} KB
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="code-discard-btn"
              disabled={!dirty || buffer.saving}
              onClick={handleDiscard}
              className="oc-tactile inline-flex items-center gap-1 rounded-lg border disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Discard</span>
            </button>
            <button
              type="button"
              data-testid="code-save-btn"
              disabled={!dirty || buffer.oversized || buffer.saving}
              onClick={() => void handleSave()}
              className="oc-tactile inline-flex items-center justify-center gap-1.5 rounded-lg disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer whitespace-nowrap min-w-[88px]"
              style={{ background: 'var(--oc-brand)' }}
            >
              {savedFlash && (
                <span
                  data-testid="code-save-medallion"
                  className="w-3.5 h-3.5 rounded-full bg-white/25 inline-flex items-center justify-center"
                >
                  <Check className="w-2.5 h-2.5" />
                </span>
              )}
              <span>{buffer.saving ? 'Saving…' : 'Save (⌘S)'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
