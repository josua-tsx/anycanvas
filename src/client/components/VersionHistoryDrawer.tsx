import { History, RotateCcw, X } from 'lucide-react';
import type { Artboard, ArtboardVersion } from '../../shared/types.js';

export interface VersionHistoryDrawerProps {
  artboard: Artboard;
  versions: ArtboardVersion[];
  loading: boolean;
  onRevert: (artboardId: string, versionId: string) => Promise<void>;
  onClose: () => void;
}

export function VersionHistoryDrawer({
  artboard,
  versions,
  loading,
  onRevert,
  onClose,
}: VersionHistoryDrawerProps) {
  const ordered = [...versions].reverse();

  return (
    <aside
      data-testid="version-history-drawer"
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <History className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-mute)' }} />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 truncate">Version History</h2>
            <p className="text-[11px] text-slate-400 truncate">{artboard.title}</p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close Version History"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading ? (
          <p className="text-xs text-slate-400 text-center py-6">Loading versions...</p>
        ) : ordered.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-6">No versions recorded</p>
        ) : (
          ordered.map((ver) => {
            const isCurrent = ver.id === artboard.currentVersionId;
            const sourceBadge = [ver.source.agent, ver.source.model].filter(Boolean).join(' / ');
            return (
              <div
                key={ver.id}
                data-testid={`version-item-${ver.versionNumber}`}
                className={`rounded-md border p-2.5 text-xs space-y-1.5 ${
                  isCurrent
                    ? 'border-indigo-500/50 bg-indigo-950/30'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">
                    v{ver.versionNumber} {isCurrent && '(Current)'}
                  </span>
                  {!isCurrent && (
                    <button
                      type="button"
                      onClick={() => void onRevert(artboard.id, ver.id)}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 hover:bg-indigo-600 px-2 py-0.5 text-[11px] text-slate-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Revert
                    </button>
                  )}
                </div>
                {ver.note && <p className="text-slate-300">{ver.note}</p>}
                {sourceBadge && <p className="text-[11px] text-indigo-300">{sourceBadge}</p>}
                <p className="text-[10px] text-slate-500">
                  {new Date(ver.createdAt).toLocaleString()}
                </p>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
