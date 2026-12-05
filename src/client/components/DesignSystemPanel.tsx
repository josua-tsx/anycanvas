import { AlertTriangle, FileText, RefreshCw, Unlink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Board } from '../../shared/types.js';

export interface DesignSystemPanelProps {
  board: Board;
  onSaveDesignSystem: (input: { designMd: string; tokensCss: string }) => Promise<void>;
  onRefreshFromDisk: (path?: string) => Promise<void>;
  onUnlinkPath: () => Promise<void>;
  onClose: () => void;
}

export function DesignSystemPanel({
  board,
  onSaveDesignSystem,
  onRefreshFromDisk,
  onUnlinkPath,
  onClose,
}: DesignSystemPanelProps) {
  const [designMd, setDesignMd] = useState(board.designMd);
  const [tokensCss, setTokensCss] = useState(board.tokensCss);
  const [linkedPath, setLinkedPath] = useState(board.linkedDesignMdPath ?? '');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setDesignMd(board.designMd);
    setTokensCss(board.tokensCss);
    setLinkedPath(board.linkedDesignMdPath ?? '');
  }, [board.id, board.designMd, board.tokensCss, board.linkedDesignMdPath]);

  useEffect(() => {
    setErrorMessage(null);
    setStatusMessage(null);
  }, [board.id]);

  const handleSave = async () => {
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onSaveDesignSystem({ designMd, tokensCss });
      setStatusMessage('Saved design system.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save design system.');
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const trimmed = linkedPath.trim();
      await onRefreshFromDisk(trimmed.length > 0 ? trimmed : undefined);
      setStatusMessage('Refreshed DESIGN.md from disk.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to refresh DESIGN.md.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleUnlink = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    await onUnlinkPath();
    setLinkedPath('');
    setStatusMessage('Unlinked local DESIGN.md path.');
  };

  return (
    <aside
      data-testid="design-system-panel"
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div className="px-3 h-10 flex items-center justify-between" style={{ borderBottom: '1px solid var(--oc-hair)' }}>
        <div className="flex items-center gap-3 text-[12px]">
          <FileText className="w-3.5 h-3.5" style={{ color: 'var(--oc-mute)' }} />
          <span>DESIGN.md</span>
        </div>
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="h-7 px-2 rounded text-[11px] font-medium cursor-pointer"
          style={{ color: 'var(--oc-dock-mute)', border: '1px solid var(--oc-hair)' }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        <button
          type="button"
          aria-label="Close Design System panel"
          onClick={onClose}
          className="p-1 rounded cursor-pointer"
          style={{ color: 'var(--oc-mute)' }}
        >
          <X className="w-4 h-4" />
        </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {errorMessage && (
          <div
            data-testid="design-md-error"
            role="alert"
            className="rounded-md border border-rose-500/40 bg-rose-950/60 p-2.5 text-xs text-rose-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {statusMessage && (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-2 text-xs text-emerald-200">
            {statusMessage}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-300" htmlFor="linked-design-md-path">
            Linked local DESIGN.md path
          </label>
          <input
            id="linked-design-md-path"
            type="text"
            value={linkedPath}
            onChange={(e) => setLinkedPath(e.target.value)}
            placeholder="/path/to/repo/DESIGN.md"
            className="w-full rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshing || (!linkedPath.trim() && !board.linkedDesignMdPath)}
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-2.5 py-1.5 text-xs font-medium text-slate-100 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh from Disk
            </button>
            {board.linkedDesignMdPath && (
              <button
                type="button"
                onClick={() => void handleUnlink()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                Unlink
              </button>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-300" htmlFor="board-design-md">
            DESIGN.md
          </label>
          <textarea
            id="board-design-md"
            rows={8}
            value={designMd}
            onChange={(e) => setDesignMd(e.target.value)}
            placeholder="# Design System guidelines..."
            className="w-full rounded-md bg-slate-950 border border-slate-700 p-2.5 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-300" htmlFor="board-tokens-css">
            Shared CSS Tokens (:root)
          </label>
          <textarea
            id="board-tokens-css"
            rows={6}
            value={tokensCss}
            onChange={(e) => setTokensCss(e.target.value)}
            placeholder=":root { --brand: #4f46e5; }"
            className="w-full rounded-md bg-slate-950 border border-slate-700 p-2.5 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="p-4 border-t border-slate-800">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="w-full rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Design System'}
        </button>
      </div>
    </aside>
  );
}
