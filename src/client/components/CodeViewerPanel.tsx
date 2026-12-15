import { Check, Copy, Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { extractStyleBlocksFromHtml } from '../../shared/css-tokens.js';
import type { Artboard } from '../../shared/types.js';

export type CodeViewerFormat = 'html' | 'css';

export function extractCssFromArtboardHtml(
  html: string,
  boardTokensCss?: string | null,
  artboardTokensCss?: string | null,
): string {
  const parts: string[] = [];
  const cleanBoardTokens = boardTokensCss?.trim() ?? '';
  if (cleanBoardTokens) {
    parts.push(`/* Board tokens */\n${cleanBoardTokens}`);
  }
  const cleanArtboardTokens = artboardTokensCss?.trim() ?? '';
  if (cleanArtboardTokens) {
    parts.push(`/* Artboard tokens */\n${cleanArtboardTokens}`);
  }
  const styleBlocks = extractStyleBlocksFromHtml(html)
    .map((block) => block.trim())
    .filter(Boolean);
  if (styleBlocks.length > 0) {
    parts.push(styleBlocks.join('\n\n'));
  }
  return parts.length > 0 ? parts.join('\n\n') : '/* No CSS rules or tokens found */';
}

export function splitCodeLines(source: string): string[] {
  if (!source) {
    return [''];
  }
  return source.split('\n');
}

export interface CodeViewerPanelProps {
  artboard: Artboard;
  boardTokensCss?: string | null;
  onShowToast?: (message: string) => void;
}

export function CodeViewerPanel({ artboard, boardTokensCss, onShowToast }: CodeViewerPanelProps) {
  const [format, setFormat] = useState<CodeViewerFormat>('html');
  const [copied, setCopied] = useState(false);

  const cssSource = useMemo(
    () => extractCssFromArtboardHtml(artboard.html, boardTokensCss, artboard.tokensCss),
    [artboard.html, boardTokensCss, artboard.tokensCss],
  );

  const activeSource = format === 'html' ? artboard.html : cssSource;
  const numberedLines = useMemo(
    () =>
      splitCodeLines(activeSource).map((text, idx) => ({
        lineNumber: idx + 1,
        text,
      })),
    [activeSource],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeSource);
      setCopied(true);
      onShowToast?.(`${format.toUpperCase()} copied to clipboard.`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onShowToast?.('Clipboard unavailable.');
    }
  };

  const handleDownloadHtml = () => {
    const slug =
      artboard.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'artboard';
    const blob = new Blob([artboard.html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      data-testid="code-viewer-panel"
      className="flex flex-col flex-1 min-h-0 overflow-hidden"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 shrink-0 border-b"
        style={{ borderColor: 'var(--oc-border)' }}
      >
        <div
          className="inline-flex items-center p-0.5 rounded-lg border"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
          }}
          role="tablist"
          aria-label="Code format"
        >
          <button
            type="button"
            role="tab"
            data-testid="code-viewer-tab-html"
            aria-selected={format === 'html'}
            onClick={() => setFormat('html')}
            className="px-2.5 py-1 rounded-md text-[11.5px] font-semibold cursor-pointer transition-colors"
            style={{
              background: format === 'html' ? 'var(--oc-surface)' : 'transparent',
              color: format === 'html' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            HTML
          </button>
          <button
            type="button"
            role="tab"
            data-testid="code-viewer-tab-css"
            aria-selected={format === 'css'}
            onClick={() => setFormat('css')}
            className="px-2.5 py-1 rounded-md text-[11.5px] font-semibold cursor-pointer transition-colors"
            style={{
              background: format === 'css' ? 'var(--oc-surface)' : 'transparent',
              color: format === 'css' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            CSS
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="code-viewer-copy-btn"
            onClick={() => void handleCopy()}
            className="h-7 px-2.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1.5 border cursor-pointer transition-colors"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            data-testid="code-viewer-download-btn"
            onClick={handleDownloadHtml}
            title="Download .html"
            aria-label="Download .html"
            className="h-7 px-2 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1 border cursor-pointer transition-colors"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>.html</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-3" style={{ background: 'var(--oc-surface)' }}>
        <pre
          data-testid="code-viewer-pre"
          className="m-0 text-[12px] leading-[1.55] font-mono select-text"
          style={{ color: 'var(--oc-text)' }}
        >
          <code>
            {numberedLines.map((entry) => (
              <div key={entry.lineNumber} className="flex gap-3">
                <span
                  className="select-none text-right shrink-0 w-8 tabular-nums"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  {entry.lineNumber}
                </span>
                <span className="whitespace-pre-wrap break-all flex-1">{entry.text || ' '}</span>
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
