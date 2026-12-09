import { html as htmlLang } from '@codemirror/lang-html';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { AlertTriangle, Check, Copy, Download, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Artboard, MAX_ARTBOARD_HTML_BYTES } from '../../shared/types.js';

export interface LiveCodeDraftSnapshot {
  artboardId: string;
  html: string;
  dirty: boolean;
  oversized: boolean;
}

export interface CodeViewerModalProps {
  artboard: Artboard;
  liveDraft: LiveCodeDraftSnapshot | null;
  onClose: () => void;
}

const VIEWER_THEME = EditorView.theme({
  '&': {
    backgroundColor: 'var(--oc-bg)',
    color: 'var(--oc-text)',
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
    fontSize: '12.5px',
    height: '100%',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'inherit',
  },
  '.cm-content': {
    padding: '12px 0',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--oc-surface)',
    color: 'var(--oc-text-subtle)',
    borderRight: '1px solid var(--oc-border)',
  },
  '.cm-activeLineGutter, .cm-activeLine': {
    backgroundColor: 'var(--oc-surface)',
  },
});

const VIEWER_HIGHLIGHT = HighlightStyle.define([
  { tag: tags.tagName, color: 'var(--oc-sky-bright)' },
  { tag: tags.attributeName, color: 'var(--oc-accent)' },
  { tag: tags.attributeValue, color: 'var(--oc-success)' },
  { tag: tags.string, color: 'var(--oc-success)' },
  { tag: tags.comment, color: 'var(--oc-text-subtle)', fontStyle: 'italic' },
  { tag: tags.keyword, color: 'var(--oc-warning)' },
  { tag: tags.number, color: 'var(--oc-accent)' },
]);

export function CodeViewerModal({ artboard, liveDraft, onClose }: CodeViewerModalProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [copied, setCopied] = useState(false);

  const usingLiveDraft = liveDraft !== null && liveDraft.artboardId === artboard.id;
  const displayedHtml = usingLiveDraft ? liveDraft.html : artboard.html;
  const isUnsaved = usingLiveDraft && liveDraft.dirty;
  const isOversized = usingLiveDraft && liveDraft.oversized;
  const maxKb = Math.round(MAX_ARTBOARD_HTML_BYTES / 1024);
  const byteSizeKb = (new TextEncoder().encode(displayedHtml).byteLength / 1024).toFixed(1);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const state = EditorState.create({
      doc: displayedHtml,
      extensions: [
        lineNumbers(),
        htmlLang(),
        syntaxHighlighting(VIEWER_HIGHLIGHT),
        VIEWER_THEME,
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [displayedHtml]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(displayedHtml);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard permission errors.
    }
  };

  return (
    <div
      data-testid="code-viewer-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Code Viewer: ${artboard.title}`}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/65 backdrop-blur-xs p-5"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="oc-surface-dark oc-pop-in w-full max-w-4xl h-[86vh] rounded-[24px] overflow-hidden flex flex-col border"
        style={{
          background: 'var(--oc-bg)',
          borderColor: 'var(--oc-border-strong)',
          boxShadow: 'var(--oc-shadow-lg)',
        }}
      >
        <div className="oc-code-crest h-14 px-5 flex items-center justify-between gap-3 shrink-0">
          <div className="relative z-10 flex items-center gap-2 min-w-0">
            <h2
              className="text-[13.5px] font-semibold truncate"
              style={{ color: 'var(--oc-text)' }}
            >
              {artboard.title}
            </h2>
            <span
              className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
              style={{
                background: 'var(--oc-surface-2)',
                color: 'var(--oc-text-muted)',
              }}
            >
              Read-only
            </span>
            {isUnsaved && (
              <span
                data-testid="code-viewer-unsaved-badge"
                className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                style={{
                  background: 'var(--oc-warning-bg)',
                  color: 'var(--oc-warning)',
                }}
              >
                Unsaved
              </span>
            )}
          </div>

          <div className="relative z-10 flex items-center gap-2 shrink-0">
            <a
              href={`/api/artboards/${encodeURIComponent(artboard.id)}/export.html`}
              download
              className="h-8 px-3 rounded-full border inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </a>

            <button
              type="button"
              data-testid="code-viewer-copy-btn"
              onClick={() => void handleCopy()}
              className="oc-sky-cta h-8 px-3.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold cursor-pointer min-w-[112px]"
            >
              {copied ? (
                <span className="w-4 h-4 rounded-full bg-white/20 inline-flex items-center justify-center">
                  <Check className="w-3 h-3" />
                </span>
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Copied' : 'Copy code'}</span>
            </button>

            <button
              type="button"
              data-testid="code-viewer-close-btn"
              aria-label="Close code viewer"
              onClick={onClose}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer"
              style={{ background: 'var(--oc-surface-2)', color: 'var(--oc-text-muted)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isOversized && (
          <div
            data-testid="code-viewer-oversized-banner"
            className="px-4 py-2 text-[11.5px] flex items-center gap-2 shrink-0"
            style={{
              background: 'var(--oc-danger-bg)',
              borderBottom: '1px solid var(--oc-danger)',
              color: 'var(--oc-danger)',
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Draft exceeds {maxKb} KB UTF-8 limit. Trim in Inspector before saving.</span>
          </div>
        )}

        <div ref={hostRef} className="flex-1 min-h-0 overflow-hidden" />

        <div
          className="h-[42px] px-5 flex items-center justify-between gap-3 text-[11px] shrink-0"
          style={{
            background: 'var(--oc-surface)',
            borderTop: '1px solid var(--oc-border)',
            color: 'var(--oc-text-subtle)',
          }}
        >
          <span className="oc-font-mono tabular-nums">
            {byteSizeKb} KB · {isUnsaved ? 'Live unsaved buffer' : 'Saved HTML'}
          </span>
          <span>Press Esc to close without discarding edits</span>
        </div>
      </div>
    </div>
  );
}
